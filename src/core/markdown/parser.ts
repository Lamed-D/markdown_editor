/**
 * @fileoverview Self-implemented zero-dependency Markdown block & inline parser
 * supporting CommonMark, GFM tables/task-lists/strikethrough/autolinks, and
 * extensions (YAML front matter, `[toc]`, callouts, footnotes, math,
 * highlight, underline, superscript, subscript).
 *
 * Replaces `markdown-it` and `prosemirror-markdown`.
 */

import { DocNode, Fragment, Mark, Schema } from '../editor/model';
import { displayWidth } from './textWidth';

/** A letter or digit of any script (or `_`): `_` next to one is inside a word, not emphasis. */
const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

/**
 * `[!KIND]` or `[!KIND|label]` on the first line of a blockquote. GitHub kinds (NOTE … CAUTION)
 * keep the rest of that line as body text; the study-note kinds (SUMMARY, MEMO, CHECK, QUESTION)
 * read it as the card title, as Obsidian does.
 */
const CALLOUT_TAG_RE =
  /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|SUMMARY|MEMO|CHECK|QUESTION)(?:\|([^\]\n]*))?\](?:\s+([\s\S]*))?$/i;

/** Callout kinds whose marker line carries a title instead of body text. */
export const TITLED_CALLOUT_KINDS: ReadonlySet<string> = new Set(['SUMMARY', 'MEMO', 'CHECK', 'QUESTION']);

interface LineListItem {
  indent: number;
  isOrdered: boolean;
  order: number;
  markerChar: string;
  isTask: boolean;
  checked: boolean;
  lines: string[];
  /** Column where the item's content starts: continuation lines lose this much indent. */
  contentIndent: number;
  /** First line as written, before a `[ ]` task marker was split off. */
  rawBody: string;
  hadBlankBetween: boolean;
}

/**
 * Unescapes standard Markdown backslash-escaped ASCII punctuation.
 */
function unescapeMd(str: string): string {
  return str.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1');
}

/**
 * Splits a GFM table row into trimmed cell strings while respecting escaped `\|` and inline code spans.
 */
function splitTableCells(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  let inCode = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length) {
      // `\|` only exists to keep a pipe from ending the cell (GFM), also inside code spans:
      // the cell content is a plain `|`. Keeping the backslash made it grow on every save.
      current += trimmed[i + 1] === '|' ? '|' : ch + trimmed[i + 1];
      i++;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

/**
 * Parses a GFM table alignment separator row (`| :--- | :---: | ---: | --- |`).
 */
function parseTableAlignments(line: string): Array<'left' | 'center' | 'right' | null> | null {
  if (!line.includes('|') && !/^\s*[-:]+\s*$/.test(line)) return null;
  const cells = splitTableCells(line);
  if (cells.length === 0) return null;

  const aligns: Array<'left' | 'center' | 'right' | null> = [];
  for (const cell of cells) {
    if (!/^:?-{1,}:?$/.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) aligns.push('center');
    else if (left) aligns.push('left');
    else if (right) aligns.push('right');
    else aligns.push(null);
  }
  return aligns;
}

export type RefLinkMap = Map<string, { href: string; title: string }>;

// Inline HTML the parser turns into nodes or marks. The serializer uses the same patterns
// (through `startsInlineMarkup`) to decide when a literal `<` has to be escaped.
const RE_BR = /^<br\s*\/?>/i;
const RE_HTML_COMMENT = /^<!--[\s\S]*?-->/;
const RE_UNDERLINE = /^<u>([\s\S]*?)<\/u>/i;
const RE_HTML_IMG = /^<img\s+([^>]+?)\s*\/?>/i;
const RE_HTML_MARK = /^<(b|strong|i|em|del|s|mark|sup|sub|code)\b[^>]*>([\s\S]*?)<\/\1>/i;
const RE_HTML_ANCHOR = /^<a\s+([^>]+?)>([\s\S]*?)<\/a>/i;
const RE_RICH_INLINE_PAIR =
  /^<(span|kbd|abbr|font|small|big|var|samp|cite|q|time|ruby|rt|rp|video|audio|iframe)\b[^>]*>[\s\S]*?<\/\1>/i;
const RE_RICH_INLINE_VOID = /^<(video|audio|iframe|source)\b[^>]*\/?>/i;
const RE_ANGLE_LINK = /^<(https?:\/\/[^\s<>]+)>/i;
const INLINE_HTML_PATTERNS = [
  RE_BR,
  RE_HTML_COMMENT,
  RE_UNDERLINE,
  RE_HTML_IMG,
  RE_HTML_MARK,
  RE_HTML_ANCHOR,
  RE_RICH_INLINE_PAIR,
  RE_RICH_INLINE_VOID,
  RE_ANGLE_LINK
];

/** Index of the `$` closing inline math opened at `start`, or -1 when `$` there is literal. */
function findInlineMathClose(text: string, start: number): number {
  const next = text[start + 1];
  if (!next || next === '$' || /\s/.test(next)) return -1;
  let pos = start + 1;
  while (pos < text.length) {
    if (text[pos] === '\\') {
      pos += 2;
      continue;
    }
    if (text[pos] === '\n') return -1;
    if (text[pos] === '$') {
      const before = text[pos - 1];
      const after = text[pos + 1] ?? '';
      return before && !/\s/.test(before) && !/\d/.test(after) ? pos : -1;
    }
    pos++;
  }
  return -1;
}

/**
 * Whether the parser would read the character at `index` as the start of markup (emphasis,
 * highlight, superscript, inline math, inline HTML) instead of literal text. The serializer
 * escapes exactly these characters, so text keeps its meaning without escaping every `_`,
 * `$` or `<` in a document.
 */
export function startsInlineMarkup(text: string, index: number): boolean {
  const ch = text[index];
  if (ch === '<') {
    const rest = text.slice(index);
    return INLINE_HTML_PATTERNS.some((re) => re.test(rest));
  }
  if (ch === '$') return findInlineMathClose(text, index) !== -1;
  if (ch === '_' || ch === '=' || ch === '^' || ch === '*' || ch === '~') {
    return matchDelimitedSpan(text, index) !== null;
  }
  return false;
}

/**
 * Parses inline Markdown syntax (marks, links, images, inline math, footnotes, hard breaks)
 * into an array of inline {@link DocNode}s.
 */
let activeRefLinks: RefLinkMap | undefined;

/** Keys of the link definitions a reference resolved to during the current parse. */
let usedRefKeys: Set<string> | undefined;

/**
 * Definition lines (trimmed) that no reference uses. They stay in the text and become raw
 * blocks written back unchanged, so saving does not delete them (`[//]: # (comment)`).
 */
let keptDefLines: Set<string> | undefined;

function isKeptDefLine(line: string): boolean {
  return keptDefLines !== undefined && keptDefLines.has(line.trim()) && REF_DEF_RE.test(line);
}

/**
 * When enabled, a single newline inside a paragraph is kept as a real line break character
 * (and written back unchanged) instead of being folded into a space. Matches the
 * "단일 줄바꿈 유지" (preserve single line break) option.
 */
let preserveSingleLineBreak = false;

export function setPreserveSingleLineBreak(enabled: boolean): void {
  preserveSingleLineBreak = enabled;
}

export function isPreserveSingleLineBreak(): boolean {
  return preserveSingleLineBreak;
}

export function parseInline(
  text: string,
  schema: Schema,
  activeMarks: readonly Mark[] = Mark.none,
  refLinks: RefLinkMap | undefined = activeRefLinks
): DocNode[] {
  const nodes: DocNode[] = [];
  let plainBuf = '';

  const flushPlain = () => {
    if (plainBuf.length > 0) {
      nodes.push(schema.text(unescapeMd(plainBuf), activeMarks));
      plainBuf = '';
    }
  };

  const len = text.length;
  let i = 0;

  while (i < len) {
    const ch = text[i];

    // 1. Backslash escape or backslash hard break
    if (ch === '\\' && i + 1 < len) {
      if (text[i + 1] === '\n') {
        flushPlain();
        nodes.push(schema.nodes.hard_break.create());
        i += 2;
        continue;
      }
      plainBuf += text.slice(i, i + 2);
      i += 2;
      continue;
    }

    // 2. Hard break: two+ trailing spaces before newline, or <br> / <br/>
    if (ch === ' ' && /^ {2,}\n/.test(text.slice(i))) {
      const m = /^ {2,}\n/.exec(text.slice(i))!;
      flushPlain();
      nodes.push(schema.nodes.hard_break.create());
      i += m[0].length;
      continue;
    }
    if (ch === '\n') {
      plainBuf += preserveSingleLineBreak ? '\n' : ' ';
      i++;
      continue;
    }
    if (ch === '<') {
      const brMatch = RE_BR.exec(text.slice(i));
      if (brMatch) {
        flushPlain();
        nodes.push(schema.nodes.hard_break.create());
        i += brMatch[0].length;
        continue;
      }

      // HTML comment <!-- ... -->
      const commentMatch = RE_HTML_COMMENT.exec(text.slice(i));
      if (commentMatch && schema.nodes.html_inline) {
        flushPlain();
        nodes.push(schema.nodes.html_inline.create({ html: commentMatch[0] }));
        i += commentMatch[0].length;
        continue;
      }

      // <u>underline</u>
      const uMatch = RE_UNDERLINE.exec(text.slice(i));
      if (uMatch) {
        flushPlain();
        const uMark = schema.marks.underline.create().addToSet(activeMarks);
        nodes.push(...parseInline(uMatch[1], schema, uMark));
        i += uMatch[0].length;
        continue;
      }

      // HTML <img> tag (supports zoom / width attributes)
      const imgMatch = RE_HTML_IMG.exec(text.slice(i));
      if (imgMatch) {
        const attrs = parseHtmlTagAttrs(imgMatch[1]);
        if (attrs.src) {
          flushPlain();
          const styleZoom = attrs.style ? (/zoom\s*:\s*([^;]+)/i.exec(attrs.style)?.[1]?.trim() ?? null) : null;
          const styleWidth = attrs.style ? (/width\s*:\s*([^;]+)/i.exec(attrs.style)?.[1]?.trim() ?? null) : null;
          nodes.push(
            schema.nodes.image.create({
              src: attrs.src,
              alt: attrs.alt ?? '',
              title: attrs.title ?? '',
              width: attrs.width ?? styleWidth,
              zoom: styleZoom,
              ...(schema.nodes.image.spec.attrs?.align ? { align: imageAlign(attrs.align) } : {}),
              useHtml: true
            })
          );
          i += imgMatch[0].length;
          continue;
        }
      }

      // HTML inline semantic tags mapped to editor marks
      const htmlMarkMatch = RE_HTML_MARK.exec(text.slice(i));
      if (htmlMarkMatch) {
        const tag = htmlMarkMatch[1].toLowerCase();
        const markMap: Record<string, string> = {
          b: 'strong',
          strong: 'strong',
          i: 'em',
          em: 'em',
          del: 'strike',
          s: 'strike',
          mark: 'highlight',
          sup: 'sup',
          sub: 'sub',
          code: 'code'
        };
        const markType = schema.marks[markMap[tag]];
        if (markType) {
          flushPlain();
          const nextMarks = markType.create().addToSet(activeMarks);
          if (tag === 'code') {
            nodes.push(schema.text(htmlMarkMatch[2], nextMarks));
          } else {
            nodes.push(...parseInline(htmlMarkMatch[2], schema, nextMarks));
          }
          i += htmlMarkMatch[0].length;
          continue;
        }
      }

      // HTML <a href="...">text</a>
      const anchorMatch = RE_HTML_ANCHOR.exec(text.slice(i));
      if (anchorMatch) {
        const attrs = parseHtmlTagAttrs(anchorMatch[1]);
        if (attrs.href !== undefined) {
          flushPlain();
          const linkMark = schema.marks.link
            .create({ href: attrs.href, title: attrs.title ?? '' })
            .addToSet(activeMarks);
          nodes.push(...parseInline(anchorMatch[2], schema, linkMark));
          i += anchorMatch[0].length;
          continue;
        }
      }

      // Rich inline HTML (<span style=...>, <kbd>, <video>, <audio>, <iframe>, <font>, etc.)
      const richInlineMatch = RE_RICH_INLINE_PAIR.exec(text.slice(i)) ?? RE_RICH_INLINE_VOID.exec(text.slice(i));
      if (richInlineMatch && schema.nodes.html_inline) {
        flushPlain();
        nodes.push(schema.nodes.html_inline.create({ html: richInlineMatch[0] }));
        i += richInlineMatch[0].length;
        continue;
      }

      // Angle-bracket autolink <https://...>
      const angleLink = RE_ANGLE_LINK.exec(text.slice(i));
      if (angleLink) {
        flushPlain();
        const href = angleLink[1];
        const linkMark = schema.marks.link.create({ href, title: '' }).addToSet(activeMarks);
        nodes.push(schema.text(href, linkMark));
        i += angleLink[0].length;
        continue;
      }
    }

    // 3. Inline code span (`...` / ``...``)
    if (ch === '`') {
      let tickCount = 1;
      while (i + tickCount < len && text[i + tickCount] === '`') tickCount++;
      const closeNeedle = '`'.repeat(tickCount);
      let closeIdx = text.indexOf(closeNeedle, i + tickCount);
      while (closeIdx !== -1 && text[closeIdx + tickCount] === '`') {
        while (closeIdx < len && text[closeIdx] === '`') closeIdx++;
        closeIdx = text.indexOf(closeNeedle, closeIdx);
      }
      if (closeIdx !== -1) {
        flushPlain();
        let codeStr = text.slice(i + tickCount, closeIdx);
        if (codeStr.length >= 2 && codeStr.startsWith(' ') && codeStr.endsWith(' ') && codeStr.trim().length > 0) {
          codeStr = codeStr.slice(1, -1);
        }
        const codeMark = schema.marks.code.create().addToSet(activeMarks);
        nodes.push(schema.text(codeStr, codeMark));
        i = closeIdx + tickCount;
        continue;
      }
    }

    // 4. Inline Math ($...$)
    if (ch === '$') {
      const foundClose = findInlineMathClose(text, i);
      if (foundClose !== -1) {
        flushPlain();
        const latex = text.slice(i + 1, foundClose);
        nodes.push(schema.nodes.inline_math.create({ latex }));
        i = foundClose + 1;
        continue;
      }
    }

    // 5. Image (![alt](src "title") or ![alt][ref])
    if (ch === '!' && text[i + 1] === '[') {
      const parsed = parseBracketLink(text, i + 1, refLinks);
      if (parsed) {
        flushPlain();
        nodes.push(
          schema.nodes.image.create({
            alt: unescapeMd(parsed.label),
            src: parsed.href,
            title: parsed.title
          })
        );
        i = parsed.end;
        continue;
      }
    }

    // 6. Footnote Reference ([^label]) or Link ([text](href "title") or [text][ref])
    if (ch === '[') {
      const fnMatch = /^\[\^([^\]\s\n]+)\]/.exec(text.slice(i));
      if (fnMatch) {
        flushPlain();
        nodes.push(schema.nodes.footnote_ref.create({ label: fnMatch[1] }));
        i += fnMatch[0].length;
        continue;
      }
      const parsed = parseBracketLink(text, i, refLinks);
      if (parsed) {
        flushPlain();
        const linkMark = schema.marks.link.create({ href: parsed.href, title: parsed.title }).addToSet(activeMarks);
        nodes.push(...parseInline(parsed.label, schema, linkMark, refLinks));
        i = parsed.end;
        continue;
      }
    }

    // 7. Delimiter pairs: ***, **, __, ~~, ==, *, _, ^, ~
    if (ch === '*' || ch === '_' || ch === '~' || ch === '=' || ch === '^') {
      const delimRes = tryParseDelimitedMark(text, i, schema, activeMarks);
      if (delimRes) {
        flushPlain();
        nodes.push(...delimRes.nodes);
        i = delimRes.nextIndex;
        continue;
      }
    }

    // 8. Plain URL autolink (when not already inside a link mark)
    if (
      (ch === 'h' || ch === 'H') &&
      !activeMarks.some((m) => m.type.name === 'link') &&
      (i === 0 || /[\s(]/.test(text[i - 1]))
    ) {
      const urlMatch = /^https?:\/\/[^\s<>()]+(?:\([^\s<>()]*\)[^\s<>()]*)*/i.exec(text.slice(i));
      if (urlMatch) {
        let href = urlMatch[0];
        while (/[.,;:!?]$/.test(href)) {
          href = href.slice(0, -1);
        }
        flushPlain();
        const linkMark = schema.marks.link.create({ href, title: '' }).addToSet(activeMarks);
        nodes.push(schema.text(href, linkMark));
        i += href.length;
        continue;
      }
    }

    plainBuf += ch;
    i++;
  }

  flushPlain();
  return nodes;
}

/**
 * Reads `destination "title")` after the `(` of an inline link or image. The title may be
 * written `"…"`, `'…'` or `(…)` (CommonMark), so each form can hold the other quote characters.
 * Null when the text is not written that way; the caller then reads it leniently.
 */
function parseLinkTail(text: string, from: number): { href: string; title: string; end: number } | null {
  const isSpace = (c: string | undefined): boolean => c === ' ' || c === '\t' || c === '\n';
  let p = from;
  while (isSpace(text[p])) p++;
  let href: string;
  if (text[p] === '<') {
    const close = text.indexOf('>', p + 1);
    if (close <= p + 1) return null;
    href = text.slice(p + 1, close);
    p = close + 1;
  } else {
    const start = p;
    let depth = 0;
    while (p < text.length && !isSpace(text[p])) {
      if (text[p] === '\\') {
        p += 2;
        continue;
      }
      if (text[p] === '(') depth++;
      else if (text[p] === ')') {
        if (depth === 0) break;
        depth--;
      }
      p++;
    }
    if (depth !== 0 || p === start) return null;
    href = text.slice(start, p);
  }

  let title = '';
  const destEnd = p;
  while (isSpace(text[p])) p++;
  const open = text[p];
  if (p > destEnd && (open === '"' || open === "'" || open === '(')) {
    const close = open === '(' ? ')' : open;
    let q = p + 1;
    while (q < text.length && text[q] !== close) {
      if (text[q] === '\\') q++;
      else if (open === '(' && text[q] === '(') return null;
      q++;
    }
    if (q >= text.length) return null;
    title = text.slice(p + 1, q);
    // The serializer escapes `"` only in a title that holds every kind of title delimiter.
    if (open === '"') title = title.replace(/\\"/g, '"');
    p = q + 1;
    while (isSpace(text[p])) p++;
  }
  if (text[p] !== ')') return null;
  return { href, title, end: p + 1 };
}

function parseBracketLink(
  text: string,
  bracketStart: number,
  refLinks?: RefLinkMap
): { label: string; href: string; title: string; end: number } | null {
  let depth = 0;
  let pos = bracketStart;
  while (pos < text.length) {
    if (text[pos] === '\\') {
      pos += 2;
      continue;
    }
    if (text[pos] === '[') depth++;
    else if (text[pos] === ']') {
      depth--;
      if (depth === 0) break;
    }
    pos++;
  }
  if (depth !== 0) return null;

  const label = text.slice(bracketStart + 1, pos);

  if (text[pos + 1] === '[' && refLinks) {
    const closeRef = text.indexOf(']', pos + 2);
    if (closeRef !== -1 && !text.slice(pos + 2, closeRef).includes('\n')) {
      const refId = (text.slice(pos + 2, closeRef) || label).trim().toLowerCase();
      const found = refLinks.get(refId);
      if (found) {
        usedRefKeys?.add(refId);
        return { label, href: found.href, title: found.title, end: closeRef + 1 };
      }
    }
  }

  if (text[pos + 1] !== '(') {
    if (refLinks) {
      const found = refLinks.get(label.trim().toLowerCase());
      if (found) {
        usedRefKeys?.add(label.trim().toLowerCase());
        return { label, href: found.href, title: found.title, end: pos + 1 };
      }
    }
    return null;
  }
  const tail = parseLinkTail(text, pos + 2);
  if (tail) return { label, href: tail.href, title: tail.title, end: tail.end };

  let p = pos + 2;
  // Parse destination until matching ')'
  let parenDepth = 1;
  while (p < text.length && parenDepth > 0) {
    if (text[p] === '\\') {
      p += 2;
      continue;
    }
    if (text[p] === '(') parenDepth++;
    else if (text[p] === ')') {
      parenDepth--;
      if (parenDepth === 0) break;
    }
    p++;
  }
  if (parenDepth !== 0) return null;

  const rawInner = text.slice(pos + 2, p).trim();
  const titleMatch = /^(?:<([^>]+)>|(\S+))(?:\s+["']([^"']*)["'])?$/.exec(rawInner);
  const href = titleMatch ? (titleMatch[1] ?? titleMatch[2] ?? '') : rawInner;
  const title = titleMatch?.[3] ?? '';

  return { label, href, title, end: p + 1 };
}

/** A delimiter-wrapped span (`**x**`, `_x_`, `==x==`, `^x^`...) found at a position. */
interface DelimitedSpan {
  markNames: string[];
  innerStart: number;
  innerEnd: number;
  nextIndex: number;
}

/** Pure matcher shared by the parser and by the serializer's escaping (`startsInlineMarkup`). */
function matchDelimitedSpan(text: string, start: number): DelimitedSpan | null {
  const ch = text[start];
  let run = 1;
  while (text[start + run] === ch) run++;
  const validInner = (from: number, to: number): boolean => to > from && !/^\s|\s$/.test(text.slice(from, to));

  // ***strong+em*** or ___strong+em___
  if ((ch === '*' || ch === '_') && run >= 3) {
    const closeIdx = findClosingDelimiter(text, start + 3, ch.repeat(3));
    if (closeIdx !== -1 && validInner(start + 3, closeIdx)) {
      return { markNames: ['strong', 'em'], innerStart: start + 3, innerEnd: closeIdx, nextIndex: closeIdx + 3 };
    }
  }

  // **, __, ~~, ==
  if (run >= 2 && (ch === '*' || ch === '_' || ch === '~' || ch === '=')) {
    const markName = ch === '*' || ch === '_' ? 'strong' : ch === '~' ? 'strike' : 'highlight';
    const closeIdx = findClosingDelimiter(text, start + 2, ch.repeat(2));
    if (closeIdx !== -1 && validInner(start + 2, closeIdx)) {
      return { markNames: [markName], innerStart: start + 2, innerEnd: closeIdx, nextIndex: closeIdx + 2 };
    }
  }

  // Single *, _, ^, ~
  if (ch === '*' || ch === '_' || ch === '^' || ch === '~') {
    // Underscore intraword rule: don't open emphasis inside `foo_bar_baz`
    if (ch === '_' && start > 0 && WORD_CHAR_RE.test(text[start - 1])) return null;

    const markName = ch === '*' || ch === '_' ? 'em' : ch === '^' ? 'sup' : 'sub';
    const closeIdx = findClosingSingleDelimiter(text, start + 1, ch);
    if (closeIdx !== -1 && validInner(start + 1, closeIdx)) {
      return { markNames: [markName], innerStart: start + 1, innerEnd: closeIdx, nextIndex: closeIdx + 1 };
    }
  }

  return null;
}

function tryParseDelimitedMark(
  text: string,
  start: number,
  schema: Schema,
  activeMarks: readonly Mark[]
): { nodes: DocNode[]; nextIndex: number } | null {
  const span = matchDelimitedSpan(text, start);
  if (!span) return null;
  let nextMarks = activeMarks;
  for (const name of span.markNames) nextMarks = schema.marks[name].create().addToSet(nextMarks);
  return {
    nodes: parseInline(text.slice(span.innerStart, span.innerEnd), schema, nextMarks),
    nextIndex: span.nextIndex
  };
}

function findClosingDelimiter(text: string, from: number, marker: string): number {
  let pos = from;
  while (pos < text.length) {
    if (text[pos] === '\\') {
      pos += 2;
      continue;
    }
    if (text[pos] === '`') {
      const end = text.indexOf('`', pos + 1);
      if (end !== -1) {
        pos = end + 1;
        continue;
      }
    }
    if (text.startsWith(marker, pos)) {
      return pos;
    }
    pos++;
  }
  return -1;
}

function findClosingSingleDelimiter(text: string, from: number, ch: string): number {
  let pos = from;
  while (pos < text.length) {
    if (text[pos] === '\\') {
      pos += 2;
      continue;
    }
    if (text[pos] === '`') {
      const end = text.indexOf('`', pos + 1);
      if (end !== -1) {
        pos = end + 1;
        continue;
      }
    }
    if (text[pos] === ch) {
      // Skip double marker (e.g. ** inside *...**)
      if (text[pos + 1] === ch) {
        pos += 2;
        continue;
      }
      if (ch === '_' && pos + 1 < text.length && WORD_CHAR_RE.test(text[pos + 1])) {
        pos++;
        continue;
      }
      return pos;
    }
    pos++;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// Block Parser
// ---------------------------------------------------------------------------

function parseHtmlTagAttrs(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][\w:.-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = val;
  }
  return attrs;
}

const HTML_BLOCK_START_RE =
  /^ {0,3}<(div|video|audio|iframe|details|summary|table|center|figure|figcaption|section|article|header|footer|aside|nav|main|pre|style|form|fieldset|dl)\b[^>]*>/i;

/**
 * Opening code fence: 3+ backticks or tildes. A backtick fence's info string may not contain a
 * backtick (CommonMark), so a line like ```` ```lang ```` text (inline code) is not a fence.
 */
const FENCE_OPEN_RE = /^ {0,3}(?:(`{3,})([^`]*)|(~{3,})(.*))$/;

function matchFenceOpen(line: string): { marker: string; info: string } | null {
  const m = FENCE_OPEN_RE.exec(line);
  if (!m) return null;
  return m[1] !== undefined ? { marker: m[1], info: m[2] } : { marker: m[3], info: m[4] };
}

function isBlockBoundary(lines: string[], idx: number): boolean {
  const line = lines[idx];
  if (!line || !line.trim()) return true;
  if (/^\s{0,3}#{1,6}(?:\s|$)/.test(line)) return true;
  if (matchFenceOpen(line)) return true;
  if (/^\s{0,3}\$\$/.test(line)) return true;
  if (/^\s{0,3}>/.test(line)) return true;
  if (/^\s{0,3}(?:([-*_])\s*){3,}$/.test(line)) return true;
  if (/^\s{0,3}(?:[-+*]|\d+[.)])\s+/.test(line)) return true;
  if (/^\s{0,3}\[toc\]\s*$/i.test(line)) return true;
  if (/^\s{0,3}\[\^([^\]]+)\]:\s*/.test(line)) return true;
  if (/^\s{0,3}<!--/.test(line)) return true;
  if (isKeptDefLine(line)) return true;
  if (HTML_BLOCK_START_RE.test(line)) return true;
  if (idx + 1 < lines.length && line.includes('|') && parseTableAlignments(lines[idx + 1])) return true;
  return false;
}

/** `<img align="…">` value kept on the image node ('left' | 'center' | 'right'), else null. */
function imageAlign(value: string | undefined): 'left' | 'center' | 'right' | null {
  const v = (value ?? '').trim().toLowerCase();
  return v === 'left' || v === 'center' || v === 'right' ? v : null;
}

function parseBlocks(lines: string[], schema: Schema, allowFrontMatter: boolean, lineStarts?: number[]): DocNode[] {
  const blocks: DocNode[] = [];
  let i = 0;
  // Start line of the block(s) pushed during the current loop iteration (see `lineStarts`).
  let lastStart = 0;

  // 1. YAML Front Matter (only at start of root document)
  if (allowFrontMatter && lines.length > 1 && lines[0].trim() === '---') {
    let endIdx = -1;
    for (let j = 1; j < lines.length; j++) {
      const trimmed = lines[j].trim();
      if (trimmed === '---' || trimmed === '...') {
        endIdx = j;
        break;
      }
    }
    if (endIdx !== -1) {
      const yaml = lines.slice(1, endIdx).join('\n').trimEnd();
      blocks.push(schema.nodes.front_matter.create({ yaml }));
      i = endIdx + 1;
    }
  }

  while (i < lines.length) {
    if (lineStarts) while (lineStarts.length < blocks.length) lineStarts.push(lastStart);
    const line = lines[i];

    // Skip blank lines
    if (!line.trim()) {
      i++;
      continue;
    }
    lastStart = i;

    // Link definitions nothing refers to: kept exactly as written
    if (isKeptDefLine(line)) {
      let j = i + 1;
      while (j < lines.length && isKeptDefLine(lines[j])) j++;
      blocks.push(schema.nodes.html_block.create({ html: lines.slice(i, j).join('\n') }));
      i = j;
      continue;
    }

    // [toc]
    if (/^\s{0,3}\[toc\]\s*$/i.test(line)) {
      blocks.push(schema.nodes.toc.create());
      i++;
      continue;
    }

    // HTML Block Comments (<!-- ... -->)
    if (schema.nodes.html_block && /^ {0,3}<!--/.test(line)) {
      let j: number;
      const htmlLines: string[] = [line];
      if (!line.includes('-->')) {
        j = i + 1;
        while (j < lines.length) {
          htmlLines.push(lines[j]);
          if (lines[j].includes('-->')) {
            j++;
            break;
          }
          j++;
        }
      } else {
        j = i + 1;
      }
      blocks.push(schema.nodes.html_block.create({ html: htmlLines.join('\n') }));
      i = j;
      continue;
    }

    // Block HTML (<video>, <iframe>, <div>, <details>, <table>, <center>, etc.)
    const htmlStartMatch = schema.nodes.html_block ? HTML_BLOCK_START_RE.exec(line) : null;
    if (htmlStartMatch && schema.nodes.html_block) {
      const tagName = htmlStartMatch[1].toLowerCase();
      const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
      const openRe = new RegExp(`<${tagName}\\b[^>]*>`, 'gi');
      const htmlLines: string[] = [line];
      let j = i + 1;

      const isSelfClosing = /\/>\s*$/.test(line.trim());
      if (!isSelfClosing && !closeRe.test(line)) {
        let depth =
          (line.match(openRe) ?? []).length - (line.match(new RegExp(`</${tagName}\\s*>`, 'gi')) ?? []).length;
        while (j < lines.length && depth > 0) {
          const cur = lines[j];
          htmlLines.push(cur);
          depth += (cur.match(openRe) ?? []).length;
          const closes = cur.match(new RegExp(`</${tagName}\\s*>`, 'gi')) ?? [];
          depth -= closes.length;
          j++;
        }
      }
      blocks.push(schema.nodes.html_block.create({ html: htmlLines.join('\n') }));
      i = j;
      continue;
    }

    // Display Math Block ($$ ... $$)
    const mathSingle = /^\s{0,3}\$\$(.+?)\$\$\s*$/.exec(line);
    if (mathSingle) {
      blocks.push(schema.nodes.math_block.create({ latex: mathSingle[1].trim() }));
      i++;
      continue;
    }
    if (/^\s{0,3}\$\$\s*$/.test(line)) {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== '$$') j++;
      const latex = lines
        .slice(i + 1, j)
        .join('\n')
        .trimEnd();
      blocks.push(schema.nodes.math_block.create({ latex }));
      i = j < lines.length ? j + 1 : j;
      continue;
    }

    // Fenced Code Block (``` or ~~~)
    const fenceOpen = matchFenceOpen(line);
    if (fenceOpen) {
      const fenceChar = fenceOpen.marker[0];
      const fenceLen = fenceOpen.marker.length;
      const infoString = fenceOpen.info.trim();
      const info = infoString.split(/\s+/)[0] ?? '';
      // Everything after the language (`{1,3} showLineNumbers title="a.py"`) is kept verbatim.
      const meta = infoString.slice(info.length).trim();
      let j = i + 1;
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}\\s*$`);
      while (j < lines.length && !closeRe.test(lines[j])) j++;
      // The fence's own indent (0-3 spaces) is not part of the code (CommonMark).
      const fenceIndent = line.search(/\S/);
      const codeLines = lines.slice(i + 1, j);
      const codeText = (
        fenceIndent > 0 ? codeLines.map((l) => l.replace(new RegExp(`^ {0,${fenceIndent}}`), '')) : codeLines
      ).join('\n');
      blocks.push(
        schema.nodes.code_block.create({ language: info, meta }, codeText ? schema.text(codeText) : undefined)
      );
      i = j < lines.length ? j + 1 : j;
      continue;
    }

    // ATX Heading (# .. ######)
    const atxMatch = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+\s*)?$/.exec(line);
    if (atxMatch) {
      const level = atxMatch[1].length;
      const content = (atxMatch[2] ?? '').trim();
      blocks.push(schema.nodes.heading.create({ level }, parseInline(content, schema)));
      i++;
      continue;
    }

    // Horizontal Rule (---, ***, ___)
    if (/^ {0,3}(?:([-*_])\s*){3,}$/.test(line)) {
      const stripped = line.replace(/\s+/g, '');
      if (stripped.split('').every((c) => c === stripped[0])) {
        blocks.push(schema.nodes.horizontal_rule.create());
        i++;
        continue;
      }
    }

    // Footnote Definition ([^id]: ...)
    const fnMatch = /^ {0,3}\[\^([^\]]+)\]:\s*(.*)$/.exec(line);
    if (fnMatch) {
      const label = fnMatch[1].trim();
      const parts: string[] = [fnMatch[2]];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && /^(?:\s{2,}|\t)/.test(lines[j])) {
        parts.push(lines[j].trim());
        j++;
      }
      blocks.push(schema.nodes.footnote_def.create({ label }, parseInline(parts.join(' ').trim(), schema)));
      i = j;
      continue;
    }

    // Blockquote & GitHub Callout (> [!NOTE])
    if (/^ {0,3}>/.test(line)) {
      const quoteLines: string[] = [];
      let j = i;
      while (j < lines.length) {
        const cur = lines[j];
        if (/^ {0,3}>/.test(cur)) {
          quoteLines.push(cur.replace(/^ {0,3}>\s?/, ''));
          j++;
        } else if (
          cur.trim() &&
          !isBlockBoundary(lines, j) &&
          quoteLines.length > 0 &&
          quoteLines[quoteLines.length - 1].trim()
        ) {
          // Lazy continuation
          quoteLines.push(cur);
          j++;
        } else {
          break;
        }
      }

      const firstNonEmpty = quoteLines.find((l) => l.trim().length > 0) ?? '';
      const calloutMatch = CALLOUT_TAG_RE.exec(firstNonEmpty.trim());
      if (calloutMatch) {
        const kind = calloutMatch[1].toUpperCase();
        const label = (calloutMatch[2] ?? '').trim();
        const titled = TITLED_CALLOUT_KINDS.has(kind);
        const title = titled ? (calloutMatch[3] ?? '').trim() : '';
        const restFirst = titled ? '' : (calloutMatch[3] ?? '');
        const firstIdx = quoteLines.indexOf(firstNonEmpty);
        const bodyLines = quoteLines.slice();
        if (restFirst) {
          bodyLines[firstIdx] = restFirst;
        } else {
          bodyLines.splice(firstIdx, 1);
        }
        const innerBlocks = parseBlocks(bodyLines, schema, false);
        blocks.push(
          schema.nodes.callout.create(
            { kind, label, title },
            innerBlocks.length > 0 ? innerBlocks : [schema.nodes.paragraph.create()]
          )
        );
      } else {
        const innerBlocks = parseBlocks(quoteLines, schema, false);
        blocks.push(
          schema.nodes.blockquote.create(null, innerBlocks.length > 0 ? innerBlocks : [schema.nodes.paragraph.create()])
        );
      }
      i = j;
      continue;
    }

    // GFM Table
    if (i + 1 < lines.length && line.includes('|')) {
      const aligns = parseTableAlignments(lines[i + 1]);
      if (aligns) {
        const headers = splitTableCells(line);
        const colCount = Math.max(headers.length, aligns.length);
        const headerRow = schema.nodes.table_row.create(
          null,
          Array.from({ length: colCount }, (_, c) =>
            schema.nodes.table_header.create(
              { align: aligns[c] ?? null },
              schema.nodes.paragraph.create(null, parseInline(headers[c] ?? '', schema))
            )
          )
        );

        const rows: DocNode[] = [headerRow];
        let j = i + 2;
        while (j < lines.length && lines[j].trim() && lines[j].includes('|')) {
          const cells = splitTableCells(lines[j]);
          rows.push(
            schema.nodes.table_row.create(
              null,
              Array.from({ length: colCount }, (_, c) =>
                schema.nodes.table_cell.create(
                  { align: aligns[c] ?? null },
                  schema.nodes.paragraph.create(null, parseInline(cells[c] ?? '', schema))
                )
              )
            )
          );
          j++;
        }
        // Source whose rows all have the same display width was written aligned: keep it that way
        const srcWidths = lines.slice(i, j).map((l) => displayWidth(l.trimEnd()));
        const pretty = j - i >= 3 && srcWidths.every((w) => w === srcWidths[0]);
        blocks.push(schema.nodes.table.create(pretty ? { pretty: true } : null, rows));
        i = j;
        continue;
      }
    }

    // Lists (bullet, ordered, task)
    const listMatch = /^(\s*)(([-+*])|(\d+)([.)]))\s+(.*)$/.exec(line);
    if (listMatch) {
      const { node: listNode, nextIndex } = parseListBlock(lines, i, schema);
      blocks.push(listNode);
      i = nextIndex;
      continue;
    }

    // Indented Code Block (4 spaces or tab)
    if (/^(?: {4}|\t)/.test(line)) {
      const codeLines: string[] = [];
      let j = i;
      while (j < lines.length) {
        if (/^(?: {4}|\t)/.test(lines[j])) {
          codeLines.push(lines[j].replace(/^(?: {4}|\t)/, ''));
          j++;
        } else if (!lines[j].trim() && j + 1 < lines.length && /^(?: {4}|\t)/.test(lines[j + 1])) {
          codeLines.push('');
          j++;
        } else {
          break;
        }
      }
      const text = codeLines.join('\n').replace(/\n+$/, '');
      blocks.push(schema.nodes.code_block.create({ language: '' }, text ? schema.text(text) : undefined));
      i = j;
      continue;
    }

    // Paragraph (and Setext Heading check)
    const paraLines: string[] = [line];
    let j = i + 1;
    let setextLevel: number | null = null;
    while (j < lines.length) {
      const next = lines[j];
      if (paraLines.length === 1 && /^ {0,3}(=+|-+)\s*$/.test(next)) {
        const trimmed = next.trim();
        // Setext H1 (`===`) or H2 (`---`) when preceded by plain paragraph text
        setextLevel = trimmed[0] === '=' ? 1 : 2;
        j++;
        break;
      }
      if (isBlockBoundary(lines, j)) break;
      paraLines.push(next);
      j++;
    }

    if (setextLevel !== null) {
      blocks.push(schema.nodes.heading.create({ level: setextLevel }, parseInline(paraLines[0].trim(), schema)));
    } else {
      blocks.push(schema.nodes.paragraph.create(null, parseInline(paraLines.join('\n').trim(), schema)));
    }
    i = j;
  }

  if (lineStarts) while (lineStarts.length < blocks.length) lineStarts.push(lastStart);
  return blocks;
}

function parseListBlock(lines: string[], startIndex: number, schema: Schema): { node: DocNode; nextIndex: number } {
  const firstMatch = /^(\s*)(([-+*])|(\d+)([.)]))\s+(.*)$/.exec(lines[startIndex])!;
  const baseIndent = firstMatch[1].length;
  const isOrdered = Boolean(firstMatch[4]);
  const startOrder = isOrdered ? Number(firstMatch[4]) : 1;

  const items: LineListItem[] = [];
  let i = startIndex;
  let tight = true;

  while (i < lines.length) {
    // Check blank lines between items
    let blankCount = 0;
    while (i + blankCount < lines.length && !lines[i + blankCount].trim()) {
      blankCount++;
    }
    if (i + blankCount >= lines.length) {
      i += blankCount;
      break;
    }
    if (blankCount > 0) {
      const afterBlank = lines[i + blankCount];
      const nextItemMatch = /^(\s*)(([-+*])|(\d+)([.)]))\s+(.*)$/.exec(afterBlank);
      if (nextItemMatch && nextItemMatch[1].length <= baseIndent + 1 && Boolean(nextItemMatch[4]) === isOrdered) {
        tight = false;
        i += blankCount;
      } else if (/^\s+/.test(afterBlank) && afterBlank.search(/\S/) > baseIndent && items.length > 0) {
        tight = false;
        items[items.length - 1].lines.push('');
        i += blankCount;
        continue;
      } else {
        break;
      }
    }

    const curLine = lines[i];
    const m = /^(\s*)(([-+*])|(\d+)([.)]))\s+(.*)$/.exec(curLine);
    if (m && m[1].length <= baseIndent + 1 && Boolean(m[4]) === isOrdered) {
      let body = m[6];
      let isTask = false;
      let checked = false;
      if (!isOrdered) {
        const taskM = /^\[([ xX])\](?:\s+(.*))?$/.exec(body);
        if (taskM) {
          isTask = true;
          checked = taskM[1].toLowerCase() === 'x';
          body = taskM[2] ?? '';
        }
      }
      items.push({
        indent: m[1].length,
        isOrdered,
        order: m[4] ? Number(m[4]) : 1,
        markerChar: m[3] ?? m[5] ?? '-',
        isTask,
        checked,
        lines: [body],
        // An ordered item's content starts after its number (`10. ` is 4 wide), not at 2.
        contentIndent: m[4] ? m[1].length + m[4].length + 2 : baseIndent + 2,
        rawBody: m[6],
        hadBlankBetween: false
      });
      i++;
      continue;
    }

    // Continuation or nested block belonging to current item
    if (items.length > 0 && /^\s+/.test(curLine) && curLine.search(/\S/) > baseIndent) {
      const item = items[items.length - 1];
      const stripLen = Math.min(curLine.search(/\S/), item.contentIndent);
      item.lines.push(curLine.slice(stripLen));
      i++;
      continue;
    }

    // Lazy continuation line inside paragraph of list item
    if (items.length > 0 && !isBlockBoundary(lines, i)) {
      items[items.length - 1].lines.push(curLine);
      i++;
      continue;
    }

    break;
  }

  const allTask = items.length > 0 && items.every((it) => it.isTask);
  if (allTask) {
    const taskItems = items.map((it) => {
      const childBlocks = parseBlocks(it.lines, schema, false);
      const ensured = ensureListItemBlocks(childBlocks, schema);
      return schema.nodes.task_item.create({ checked: it.checked }, ensured);
    });
    const taskAttrs = schema.nodes.task_list.spec.attrs?.tight ? { tight } : null;
    return { node: schema.nodes.task_list.create(taskAttrs, taskItems), nextIndex: i };
  }

  // In a list that mixes task and plain items, a task item stays a list item with a checkbox
  // (when the schema has one; otherwise its `[ ]` is kept as ordinary text)
  const itemTasks = Boolean(schema.nodes.list_item.spec.attrs?.checked);
  const listItems = items.map((it) => {
    if (it.isTask && !itemTasks) it.lines[0] = it.rawBody;
    const childBlocks = parseBlocks(it.lines, schema, false);
    const ensured = ensureListItemBlocks(childBlocks, schema);
    return schema.nodes.list_item.create(it.isTask && itemTasks ? { checked: it.checked } : null, ensured);
  });

  if (isOrdered) {
    return {
      node: schema.nodes.ordered_list.create({ order: startOrder, tight }, listItems),
      nextIndex: i
    };
  }
  return {
    node: schema.nodes.bullet_list.create({ tight }, listItems),
    nextIndex: i
  };
}

function ensureListItemBlocks(blocks: DocNode[], schema: Schema): DocNode[] {
  if (blocks.length === 0) return [schema.nodes.paragraph.create()];
  if (blocks[0].type.name !== 'paragraph') {
    return [schema.nodes.paragraph.create(), ...blocks];
  }
  return blocks;
}

const REF_DEF_RE = /^ {0,3}\[([^\]^\s][^\]]*)\]:\s*(?:<([^>]+)>|(\S+))(?:\s+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?\s*$/;

function extractRefLinkDefinitions(
  lines: string[],
  /** Keys whose definition lines stay in the text instead of being taken out. */
  keep?: ReadonlySet<string>
): {
  cleanedLines: string[];
  refLinks: RefLinkMap;
  /** The kept definition lines, trimmed. */
  keptLines: Set<string>;
  /** For every cleaned line, its index in the input `lines`. */
  rawIndex: number[];
} {
  const refLinks: RefLinkMap = new Map();
  const cleanedLines: string[] = [];
  const rawIndex: number[] = [];
  const keptLines = new Set<string>();
  let inFence = false;
  let fenceChar = '';

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const fenceM = inFence ? /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line) : matchFenceOpen(line);
    if (fenceM) {
      const marker = Array.isArray(fenceM) ? fenceM[1] : fenceM.marker;
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
      } else if (marker[0] === fenceChar) {
        inFence = false;
      }
      cleanedLines.push(line);
      rawIndex.push(li);
      continue;
    }
    if (!inFence) {
      const refM = REF_DEF_RE.exec(line);
      if (refM) {
        const key = refM[1].trim().toLowerCase();
        if (keep?.has(key)) {
          keptLines.add(line.trim());
          cleanedLines.push(line);
          rawIndex.push(li);
          continue;
        }
        const href = refM[2] ?? refM[3] ?? '';
        const title = refM[4] ?? refM[5] ?? refM[6] ?? '';
        if (!refLinks.has(key)) {
          refLinks.set(key, { href, title });
        }
        continue;
      }
    }
    cleanedLines.push(line);
    rawIndex.push(li);
  }
  return { cleanedLines, refLinks, rawIndex, keptLines };
}

/**
 * Parses a Markdown string into an immutable {@link DocNode} tree conforming to `schema`.
 */
export function parseMarkdownWithSchema(markdown: string, schema: Schema): DocNode {
  return parseMarkdownWithLines(markdown, schema).doc;
}

/**
 * Like {@link parseMarkdownWithSchema}, and also returns the 0-based source line (in the
 * CRLF-normalized input) where each top-level block of the document starts.
 * `topLines.length === doc.childCount` (an empty input yields one filler block at line 0).
 * `extractedLines` are the source lines of link reference definitions that were taken out of
 * the text (their targets were written into the links that use them).
 */
export function parseMarkdownWithLines(
  markdown: string,
  schema: Schema
): { doc: DocNode; topLines: number[]; extractedLines: Set<number> } {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');
  let extracted = extractRefLinkDefinitions(rawLines);
  activeRefLinks = extracted.refLinks;
  const used = new Set<string>();
  usedRefKeys = used;
  try {
    let starts: number[] = [];
    let blocks = parseBlocks(extracted.cleanedLines, schema, true, starts);
    // Definitions no reference used would be lost (used ones are written into their links):
    // parse again with those lines left in place.
    const unused = new Set([...extracted.refLinks.keys()].filter((key) => !used.has(key)));
    if (unused.size > 0 && schema.nodes.html_block) {
      extracted = extractRefLinkDefinitions(rawLines, unused);
      activeRefLinks = extracted.refLinks;
      keptDefLines = extracted.keptLines;
      starts = [];
      blocks = parseBlocks(extracted.cleanedLines, schema, true, starts);
    }
    const { rawIndex } = extracted;
    const kept = new Set(rawIndex);
    const extractedLines = new Set<number>();
    for (let li = 0; li < rawLines.length; li++) if (!kept.has(li)) extractedLines.add(li);
    if (blocks.length === 0) {
      return { doc: schema.topNodeType.createAndFill()!, topLines: [0], extractedLines };
    }
    const topLines = starts.map((s) => rawIndex[s] ?? s);
    return { doc: schema.topNodeType.create(null, Fragment.fromArray(blocks)), topLines, extractedLines };
  } finally {
    activeRefLinks = undefined;
    usedRefKeys = undefined;
    keptDefLines = undefined;
  }
}
