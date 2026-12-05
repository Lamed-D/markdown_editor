/**
 * @fileoverview Maps positions between the rendered document and its Markdown source, so the
 * rendered view and source mode can keep the cursor and scroll position when switching.
 *
 * - Rendered → source is exact: the source text is produced by {@link serializeMarkdownWithMap},
 *   which records the output range of every block.
 * - Source → rendered uses the same map when the text was not edited, and otherwise the
 *   top-level block start lines recorded by {@link parseMarkdownWithLines}.
 * - Inside a text block, offsets are aligned by walking the source and the block's plain text
 *   together and skipping Markdown syntax characters (`**`, `[`, `](url)`, escapes, prefixes).
 */

import type { DocNode } from '../../../core/editor';
import {
  parseMarkdownWithLines as parseWithLines,
  serializeMarkdownDocWithMap,
  serializeMarkdownPreservingWithMap,
  type SerializedBlock,
  type SourceSnapshot
} from '../../../core/markdown';
import { editorSchema } from '../schema';

/** Placeholder for inline leaf nodes (image, inline math, hard break…) — 1 position each. */
const LEAF = '￼';

export interface SourceMap {
  markdown: string;
  blocks: SerializedBlock[];
}

export function serializeMarkdownWithMap(doc: DocNode): SourceMap {
  return serializeMarkdownDocWithMap(doc);
}

/** The text a save would write (unedited blocks keep their source), with its block map. */
export function serializeDocumentWithMap(doc: DocNode, snapshot?: SourceSnapshot): SourceMap {
  return serializeMarkdownPreservingWithMap(doc, snapshot);
}

export function parseMarkdownWithLines(markdown: string): { doc: DocNode; topLines: number[] } {
  return parseWithLines(markdown, editorSchema);
}

/** Plain text of a text block where every content position is exactly one character. */
function plainText(node: DocNode): string {
  return node.textBetween(0, node.content.size, '', LEAF);
}

/**
 * Source offset (relative to `source`) of the `k`-th character of `plain`, skipping source
 * characters that do not appear in the plain text (Markdown syntax).
 */
export function alignTextOffset(source: string, plain: string, k: number): number {
  let i = 0;
  let j = 0;
  while (j < k && i < source.length) {
    if (plain[j] === LEAF) {
      j++;
      continue;
    }
    if (source[i] === plain[j]) j++;
    i++;
  }
  // Land right before the target character (skip syntax such as `# `, `**`, `[` in front of it).
  const target = plain[k];
  if (target !== undefined && target !== LEAF) {
    const at = source.indexOf(target, i);
    if (at >= 0) i = at;
  }
  return i;
}

/** Inverse of {@link alignTextOffset}: plain-text index reached at source offset `offset`. */
export function alignSourceOffset(source: string, plain: string, offset: number): number {
  let i = 0;
  let j = 0;
  while (i < offset && i < source.length && j < plain.length) {
    if (plain[j] === LEAF) {
      j++;
      continue;
    }
    if (source[i] === plain[j]) j++;
    i++;
  }
  return Math.min(j, plain.length);
}

function innermostBlockAtPos(blocks: SerializedBlock[], pos: number): SerializedBlock | null {
  let found: SerializedBlock | null = null;
  for (const b of blocks) {
    if (b.pos > pos) break;
    if (pos < b.pos + b.node.nodeSize) found = b;
  }
  return found;
}

function codeContentStart(markdown: string, block: SerializedBlock): number {
  const nl = markdown.indexOf('\n', block.from);
  return nl < 0 || nl >= block.to ? block.to : nl + 1;
}

/** Rendered document position → offset in `map.markdown`. */
export function docPosToSourceOffset(map: SourceMap, pos: number): number {
  const { markdown, blocks } = map;
  const block = innermostBlockAtPos(blocks, pos);
  if (!block) return pos <= 0 || blocks.length === 0 ? 0 : markdown.length;
  const { node } = block;
  if (!node.isTextblock) return block.from;
  const k = Math.max(0, Math.min(node.content.size, pos - block.pos - 1));
  if (node.type.name === 'code_block') {
    return Math.min(block.to, codeContentStart(markdown, block) + k);
  }
  return block.from + alignTextOffset(markdown.slice(block.from, block.to), plainText(node), k);
}

/** Offset in `map.markdown` → rendered position, for a source that was not edited. */
export function sourceOffsetToDocPos(map: SourceMap, offset: number): number {
  const { markdown, blocks } = map;
  // Blocks are in pre-order, so the last block containing the offset is the innermost one.
  let containing: SerializedBlock | null = null;
  let previous: SerializedBlock | null = null;
  for (const b of blocks) {
    if (b.from > offset) break;
    previous = b;
    if (offset <= b.to) containing = b;
  }
  let found = containing;
  if (!found || (!found.node.isTextblock && previous && previous.pos > found.pos)) {
    // Between blocks (a blank line, or between list items): end of the block before.
    found = previous;
  }
  if (!found) return blocks.length > 0 ? textStart(blocks[0]) : 0;
  return posInBlock(found, markdown, offset);
}

function textStart(block: SerializedBlock): number {
  return block.node.isTextblock ? block.pos + 1 : block.pos;
}

function posInBlock(block: SerializedBlock, markdown: string, offset: number): number {
  const { node } = block;
  if (!node.isTextblock) return block.pos;
  if (offset >= block.to) return block.pos + 1 + node.content.size;
  if (node.type.name === 'code_block') {
    const k = Math.max(0, offset - codeContentStart(markdown, block));
    return block.pos + 1 + Math.min(k, node.content.size);
  }
  const seg = markdown.slice(block.from, block.to);
  return block.pos + 1 + alignSourceOffset(seg, plainText(node), Math.max(0, offset - block.from));
}

/**
 * Offset in an (edited) Markdown text → position in the document parsed from it.
 * `topLines` are the start lines of the document's top-level blocks.
 */
export function sourceOffsetToParsedDocPos(
  doc: DocNode,
  topLines: number[],
  markdown: string,
  offset: number
): number {
  if (doc.childCount === 0) return 0;
  const lineStarts: number[] = [0];
  for (let i = 0; i < markdown.length; i++) if (markdown[i] === '\n') lineStarts.push(i + 1);
  let line = 0;
  while (line + 1 < lineStarts.length && lineStarts[line + 1] <= offset) line++;

  let index = 0;
  for (let t = 0; t < topLines.length && t < doc.childCount; t++) {
    if (topLines[t] <= line) index = t;
  }
  let pos = 0;
  for (let t = 0; t < index; t++) pos += doc.child(t).nodeSize;
  const top = doc.child(index);

  const segStart = lineStarts[topLines[index]] ?? 0;
  const nextLine = topLines[index + 1];
  const segEnd = nextLine !== undefined ? (lineStarts[nextLine] ?? markdown.length) : markdown.length;
  const seg = markdown.slice(segStart, segEnd);
  const rel = Math.max(0, Math.min(seg.length, offset - segStart));

  if (top.type.name === 'code_block') {
    const firstNl = seg.indexOf('\n');
    const k = firstNl < 0 ? 0 : Math.max(0, rel - firstNl - 1);
    return pos + 1 + Math.min(k, top.content.size);
  }
  if (top.isTextblock) {
    return pos + 1 + alignSourceOffset(seg, plainText(top), rel);
  }
  // Container (list, blockquote, table…): align against its text blocks joined by newlines.
  const parts: Array<{ pos: number; text: string }> = [];
  top.descendants((node, p) => {
    if (node.isTextblock) {
      parts.push({ pos: pos + 1 + p, text: plainText(node) });
      return false;
    }
    return true;
  });
  if (parts.length === 0) return pos;
  const joined = parts.map((p) => p.text).join('\n');
  let j = alignSourceOffset(seg, joined, rel);
  for (const part of parts) {
    if (j <= part.text.length) return part.pos + 1 + j;
    j -= part.text.length + 1;
  }
  const last = parts[parts.length - 1];
  return last.pos + 1 + last.text.length;
}
