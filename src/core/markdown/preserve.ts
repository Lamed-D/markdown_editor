/**
 * @fileoverview Source-preserving save: text the user did not edit is written back exactly as
 * it was read.
 *
 * The serializer writes a normalized form (escaped brackets, padded table rules, no final
 * newline…), so serializing a document that was only opened would still rewrite the file.
 * Document nodes are immutable and an edit replaces only the nodes it touches, so a top-level
 * block that was not edited is still the very object the parser produced. When a document is
 * loaded through {@link parseMarkdownPreserving}, every top-level block is registered with its
 * source text and the gap after it (blank lines and link definitions taken out of the text).
 * {@link serializeMarkdownPreserving} then writes registered blocks from their source and
 * serializes only the blocks that changed.
 */

import type { DocNode, Schema } from '../editor/model';
import { parseMarkdownWithLines } from './parser';
import { serializeMarkdownDoc, serializeMarkdownDocWithMap, type SerializedBlock } from './serializer';

export interface SourceSnapshot {
  /** Text before the first block (blank lines, link definitions). */
  prefix: string;
  blocks: DocNode[];
  /** Whether the source ended with a line break. */
  finalNewline: boolean;
}

interface BlockSource {
  snap: SourceSnapshot;
  index: number;
  /** The block's own source lines, without the trailing line break. */
  text: string;
  /** From the end of `text` to the start of the next block (or the end of the source). */
  gap: string;
}

/** Whole documents exactly as loaded → their source. */
const docSources = new WeakMap<DocNode, string>();
/** Top-level blocks of loaded documents → where they came from. */
const blockSources = new WeakMap<DocNode, BlockSource>();
/** Loaded documents → their snapshot. */
const docSnapshots = new WeakMap<DocNode, SourceSnapshot>();

const isBlank = (line: string) => line.trim() === '';

/**
 * Parses `markdown` (LF line endings) and remembers its source so that
 * {@link serializeMarkdownPreserving} can write unedited parts back unchanged.
 */
export function parseMarkdownPreserving(markdown: string, schema: Schema): DocNode {
  const text = markdown.replace(/\r\n/g, '\n');
  const { doc, topLines, extractedLines } = parseMarkdownWithLines(text, schema);
  docSources.set(doc, text);
  const snap = (text.trim() !== '' && topLines.length === doc.childCount
    ? registerBlocks(doc, text, topLines, extractedLines)
    : null) ?? { prefix: '', blocks: [], finalNewline: text.endsWith('\n') };
  docSnapshots.set(doc, snap);
  return doc;
}

/**
 * What a document opened through {@link parseMarkdownPreserving} looked like (an opaque
 * value). Keep it with the editor state and pass it to the serializer: it still knows how the
 * file ended and its link definitions after every original block was edited away.
 */
export function sourceSnapshotOf(doc: DocNode): SourceSnapshot | undefined {
  return docSnapshots.get(doc);
}

function registerBlocks(
  doc: DocNode,
  text: string,
  topLines: number[],
  extractedLines: Set<number>
): SourceSnapshot | null {
  const lines = text.split('\n');
  const lineStart: number[] = [];
  let off = 0;
  for (const line of lines) {
    lineStart.push(off);
    off += line.length + 1;
  }
  const lineEnd = (li: number) => lineStart[li] + lines[li].length;
  for (let i = 1; i < topLines.length; i++) if (topLines[i] <= topLines[i - 1]) return null;

  const snap: SourceSnapshot = {
    prefix: text.slice(0, lineStart[topLines[0]] ?? 0),
    blocks: [],
    finalNewline: text.endsWith('\n')
  };
  const entries: BlockSource[] = [];
  for (let i = 0; i < topLines.length; i++) {
    const start = topLines[i];
    const end = i + 1 < topLines.length ? topLines[i + 1] : lines.length;
    // The block's own lines end before the trailing run of blank or extracted lines.
    let last = end - 1;
    while (last > start && (isBlank(lines[last]) || extractedLines.has(last))) last--;
    const textEnd = lineEnd(last);
    const nextStart = i + 1 < topLines.length ? lineStart[end] : text.length;
    entries.push({ snap, index: i, text: text.slice(lineStart[start], textEnd), gap: text.slice(textEnd, nextStart) });
  }
  // Only trust the split if it reassembles the source exactly.
  if (snap.prefix + entries.map((e) => e.text + e.gap).join('') !== text) return null;
  for (let i = 0; i < entries.length; i++) {
    if (blockSources.has(doc.child(i))) return null; // a node shared with another document: stay safe
  }
  entries.forEach((e, i) => {
    snap.blocks.push(doc.child(i));
    blockSources.set(doc.child(i), e);
  });
  return snap;
}

/** Link definition lines (anything not blank) in a gap or prefix. */
function definitionLines(gap: string): string[] {
  return gap.split('\n').filter((line) => !isBlank(line));
}

/**
 * Serializes `doc`, writing every top-level block that was loaded through
 * {@link parseMarkdownPreserving} and not edited since from its original source.
 */
export function serializeMarkdownPreserving(doc: DocNode, snapshot?: SourceSnapshot): string {
  const whole = docSources.get(doc);
  if (whole !== undefined) return whole;
  return assembleWithMap(doc, snapshot, false).markdown;
}

/**
 * Like {@link serializeMarkdownPreserving}, also returning the output range of every block
 * (the shape of `serializeMarkdownDocWithMap`), so source mode can show the preserved text and
 * still place the cursor. Inside an unedited block whose source differs from the normalized
 * form, only the block itself is listed.
 */
export function serializeMarkdownPreservingWithMap(
  doc: DocNode,
  snapshot?: SourceSnapshot
): { markdown: string; blocks: SerializedBlock[] } {
  const assembled = assembleWithMap(doc, snapshot);
  const whole = docSources.get(doc);
  // A document opened but not split into blocks: its text wins over cursor mapping.
  if (whole !== undefined && assembled.markdown !== whole) return { markdown: whole, blocks: [] };
  return assembled;
}

/** Escapes the normalized form adds that a reader may not want: `\[`, `\]`, `\*`, `\~`, `\\`. */
const RELAXABLE = /\\[\\*~[\]]/;

/** Every link definition line of the opened source (they decide what `[text]` means). */
function sourceDefinitions(snap: SourceSnapshot): string[] {
  const defs = definitionLines(snap.prefix);
  for (const node of snap.blocks) defs.push(...definitionLines(blockSources.get(node)?.gap ?? ''));
  return defs.filter((line) => /^ {0,3}\[[^\]]+\]:/.test(line));
}

/**
 * The text of an edited top-level block with only the escapes it needs: `arr[0]` instead of
 * `arr\[0\]`. The lighter form is used only when it parses to the same block as the normalized
 * form `strict` (with the document's link definitions in view); otherwise `strict` is kept.
 */
function lighterEscapes(node: DocNode, strict: string, snap: SourceSnapshot): string {
  if (!RELAXABLE.test(strict)) return strict;
  const single = (opts: { minimalEscapes?: boolean }) =>
    serializeMarkdownDoc(node.type.schema.topNodeType.create(null, [node]), opts).replace(/\n+$/, '');
  // The block written on its own must match its slice of the whole document (no context in play)
  if (single({}) !== strict) return strict;
  const light = single({ minimalEscapes: true });
  if (light === strict) return light;
  const defs = sourceDefinitions(snap);
  const parsedFirst = (text: string) =>
    parseMarkdownWithLines(defs.length ? `${text}\n\n${defs.join('\n')}\n` : `${text}\n`, node.type.schema).doc
      .firstChild;
  const a = parsedFirst(light);
  const b = parsedFirst(strict);
  return a && b && a.eq(b) ? light : strict;
}

function assembleWithMap(
  doc: DocNode,
  snapshot?: SourceSnapshot,
  withMap = true
): { markdown: string; blocks: SerializedBlock[] } {
  const normalized = serializeMarkdownDocWithMap(doc);
  const { markdown, blocks } = normalized;
  const infos: Array<BlockSource | undefined> = [];
  doc.forEach((child) => infos.push(blockSources.get(child)));
  // Blocks of the opened source decide; the snapshot kept with the editor covers a document
  // whose original blocks were all edited.
  const snap = infos.find((i) => i)?.snap ?? snapshot;
  if (!snap) return normalized;

  // Output range and document position of every top-level block in the normalized text.
  const starts: number[] = [];
  const tops: Array<{ pos: number; node: DocNode }> = [];
  let pos = 0;
  let bi = 0;
  for (let k = 0; k < doc.childCount; k++) {
    const child = doc.child(k);
    while (bi < blocks.length && !(blocks[bi].pos === pos && blocks[bi].node === child)) bi++;
    if (bi >= blocks.length) return normalized;
    starts.push(blocks[bi].from);
    tops.push({ pos, node: child });
    pos += child.nodeSize;
  }
  const serialized = (k: number) => {
    const end = k + 1 < starts.length ? starts[k + 1] : markdown.length;
    const piece = markdown.slice(starts[k], end);
    const body = piece.replace(/\n+$/, '');
    return { body, sep: piece.slice(body.length) };
  };

  const present = new Set<DocNode>();
  doc.forEach((child) => present.add(child));
  const orphans: string[] = [];
  const outBlocks: SerializedBlock[] = [];
  let out = '';
  let cursor = 0;

  const first = infos[0];
  if (first && first.snap === snap && first.index === 0) out += snap.prefix;
  else orphans.push(...definitionLines(snap.prefix));

  for (let k = 0; k < infos.length; k++) {
    const info = infos[k];
    const own = info && info.snap === snap ? info : undefined;
    const piece = serialized(k);
    const body = own ? own.text : lighterEscapes(tops[k].node, piece.body, snap);
    const shift = out.length - starts[k];
    const top = tops[k];
    // `blocks` is in document order: walk it once (a scan per top-level block was quadratic
    // and cost most of every keystroke in a long document)
    const topEnd = top.pos + top.node.nodeSize;
    while (cursor < blocks.length && blocks[cursor].pos < top.pos) cursor++;
    const firstInTop = cursor;
    while (cursor < blocks.length && blocks[cursor].pos < topEnd) cursor++;
    if (!withMap) {
      // Saving: only the text is needed
    } else if (body === piece.body) {
      // Same text as the normalized form: every nested block range carries over.
      for (let b = firstInTop; b < cursor; b++) {
        const blk = blocks[b];
        outBlocks.push({ ...blk, from: blk.from + shift, to: Math.min(blk.to + shift, out.length + body.length) });
      }
    } else {
      outBlocks.push({ pos: top.pos, node: top.node, from: out.length, to: out.length + body.length });
    }
    out += body;
    if (k === infos.length - 1) break;
    const next = infos[k + 1];
    if (own && next && next.snap === snap && next.index === own.index + 1) {
      out += own.gap;
    } else if (own && definitionLines(own.gap).length > 0) {
      out += own.gap.endsWith('\n\n') ? own.gap : `${own.gap.replace(/\n*$/, '')}\n\n`;
    } else {
      out += piece.sep || '\n\n';
    }
  }

  // Definitions that sat after blocks that were edited or deleted: still used by other text.
  snap.blocks.forEach((node) => {
    if (!present.has(node)) orphans.push(...definitionLines(blockSources.get(node)?.gap ?? ''));
  });

  const lastInfo = infos[infos.length - 1];
  const lastOwn = lastInfo && lastInfo.snap === snap ? lastInfo : undefined;
  if (orphans.length === 0 && lastOwn && lastOwn.index === snap.blocks.length - 1) {
    // The source's last block is still last: end exactly like the source.
    out += lastOwn.gap;
  } else {
    const defs = [...(lastOwn ? definitionLines(lastOwn.gap) : []), ...orphans];
    if (defs.length > 0) out = `${out.replace(/\n+$/, '')}\n\n${defs.join('\n')}`;
    if (snap.finalNewline) out += '\n';
  }
  return { markdown: out, blocks: outBlocks };
}
