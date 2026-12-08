/**
 * @fileoverview Self-implemented Markdown serializer walking our immutable {@link DocNode}
 * tree directly (replaces `prosemirror-markdown`'s `MarkdownSerializer`).
 *
 * The output keeps the meaning of the document and is stable (serializing what was parsed
 * from it gives the same text), but it is normalized, not byte-identical to the input:
 * `*`/`+` bullets become `-`, setext headings become ATX, `__`/`_` become `**`/`*`,
 * reference-style links are written inline, and so on.
 */

import { DocNode, Mark } from '../editor/model';
import { startsInlineMarkup, TITLED_CALLOUT_KINDS } from './parser';
import { displayWidth, padToWidth } from './textWidth';

export interface SerializeOptions {
  /** Forces every list tight (`true`) or loose (`false`). Unset: each list keeps its own spacing. */
  tightLists?: boolean;
  /**
   * Leaves `*`, `~`, `[` and `]` unescaped, and escapes `\` only before punctuation. The result
   * may parse differently, so the caller must check it (see the source-preserving serializer).
   */
  minimalEscapes?: boolean;
}

/**
 * Link / image destination. One with spaces, control characters or unbalanced parentheses
 * must be wrapped in `<...>` or the link ends early in other Markdown renderers.
 */
function formatDestination(url: string): string {
  let depth = 0;
  let balanced = true;
  for (const ch of url) {
    if (ch === '(') depth++;
    else if (ch === ')' && --depth < 0) balanced = false;
  }
  if (url !== '' && balanced && depth === 0 && !/[\s<>]/.test(url)) return url;
  return `<${url.replace(/[<>]/g, '\\$&')}>`;
}

/** Escapes the characters the parser would otherwise read as the start of inline markup. */
function escapeInlineMarkup(text: string): string {
  if (!/[_=^$<]/.test(text)) return text;
  let out = text;
  let i = 0;
  while (i < out.length) {
    const ch = out[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if ((ch === '_' || ch === '=' || ch === '^' || ch === '$' || ch === '<') && startsInlineMarkup(out, i)) {
      out = `${out.slice(0, i)}\\${out.slice(i)}`;
      i += 2;
      continue;
    }
    i++;
  }
  return out;
}

/**
 * Computes the minimal backtick fence/span delimiter length that does not collide with inner backticks.
 */
function backtickString(str: string, min = 1): string {
  let len = min;
  const matches = str.match(/`+/g);
  if (matches) {
    for (const m of matches) {
      if (m.length >= len) len = m.length + 1;
    }
  }
  return '`'.repeat(len);
}

function isPlainURL(mark: Mark, parent: DocNode, index: number, side: number): boolean {
  if (mark.attrs.title) return false;
  const content = parent.maybeChild(index + (side < 0 ? -1 : 0));
  if (!content || !content.isText || content.text !== mark.attrs.href) return false;
  const next = parent.maybeChild(index + (side < 0 ? -2 : 1));
  return !next || !mark.isInSet(next.marks);
}

interface MarkSpecSerializer {
  open: string | ((state: MarkdownSerializerState, mark: Mark, parent: DocNode, index: number) => string);
  close: string | ((state: MarkdownSerializerState, mark: Mark, parent: DocNode, index: number) => string);
  mixable?: boolean;
  expelEnclosingWhitespace?: boolean;
  escape?: boolean;
}

const MARK_SERIALIZERS: Record<string, MarkSpecSerializer> = {
  em: {
    open: '*',
    close: '*',
    mixable: true,
    expelEnclosingWhitespace: true
  },
  strong: {
    open: '**',
    close: '**',
    mixable: true,
    expelEnclosingWhitespace: true
  },
  underline: {
    open: '<u>',
    close: '</u>',
    mixable: true,
    expelEnclosingWhitespace: true,
    escape: false
  },
  strike: {
    open: '~~',
    close: '~~',
    mixable: true,
    expelEnclosingWhitespace: true
  },
  highlight: {
    open: '==',
    close: '==',
    mixable: true,
    expelEnclosingWhitespace: true
  },
  sup: {
    open: '^',
    close: '^',
    mixable: true,
    expelEnclosingWhitespace: true
  },
  sub: {
    open: '~',
    close: '~',
    mixable: true,
    expelEnclosingWhitespace: true
  },
  code: {
    open(_state, _mark, parent, index) {
      return backtickString(parent.child(index).textContent);
    },
    close(_state, _mark, parent, index) {
      return backtickString(parent.child(index - 1).textContent);
    },
    escape: false
  },
  link: {
    open(_state, mark, parent, index) {
      return isPlainURL(mark, parent, index, 1) ? '<' : '[';
    },
    close(state, mark, parent, index) {
      return isPlainURL(mark, parent, index, -1)
        ? '>'
        : `](${formatDestination(String(mark.attrs.href ?? ''))}${mark.attrs.title ? ` ${state.quote(String(mark.attrs.title))}` : ''})`;
    }
  }
};

/**
 * Stateful line-oriented Markdown emitter handling indentation, block prefixes,
 * mark nesting, and inline character escaping.
 */
export class MarkdownSerializerState {
  out = '';
  /** Whether `out` is empty or ends with a line break (kept up to date by `append`). */
  private endsLine = true;
  delim = '';
  closed: DocNode | null = null;
  inTightList = false;
  /**
   * Set while writing inline content whose block ends at a newline (table cell, heading,
   * footnote definition): a hard break there is written as `<br>`.
   */
  private singleLine = false;
  readonly options: SerializeOptions;
  /**
   * When set, every block node rendered through {@link renderNode} appends `{from, to}` output
   * offsets here, in document pre-order (table internals are rendered separately and skipped).
   * `from` is where the block's own text starts (after pending blank lines and the line prefix).
   */
  blockRecords: Array<{ from: number; to: number }> | null = null;
  private pendingStarts: number[] = [];

  constructor(options: SerializeOptions = {}) {
    this.options = options;
  }

  write(add = ''): void {
    this.flushClose();
    if (this.delim && this.atBlank()) {
      this.append(this.delim);
    }
    if (this.pendingStarts.length > 0 && this.blockRecords) {
      for (const idx of this.pendingStarts) this.blockRecords[idx].from = this.out.length;
      this.pendingStarts = [];
    }
    if (add) this.append(add);
  }

  /**
   * Appends to the output and remembers whether it now ends a line. Asking the growing output
   * itself (a regex over the whole string on every write) made serializing quadratic.
   */
  private append(str: string): void {
    if (!str) return;
    this.out += str;
    this.endsLine = str.charCodeAt(str.length - 1) === 10;
  }

  atBlank(): boolean {
    return this.endsLine;
  }

  ensureNewLine(): void {
    if (!this.atBlank()) this.append('\n');
  }

  closeBlock(node: DocNode): void {
    this.closed = node;
  }

  flushClose(size = 2): void {
    if (!this.closed) return;
    if (!this.atBlank()) this.append('\n');
    if (size > 1) {
      let delimMin = this.delim;
      const trim = /\s+$/.exec(delimMin);
      if (trim) delimMin = delimMin.slice(0, delimMin.length - trim[0].length);
      for (let i = 1; i < size; i++) {
        this.append(delimMin + '\n');
      }
    }
    this.closed = null;
  }

  wrapBlock(delim: string, firstDelim: string | null, node: DocNode, f: () => void): void {
    const old = this.delim;
    this.write(firstDelim ?? delim);
    this.delim += delim;
    f();
    this.delim = old;
    this.closeBlock(node);
  }

  repeat(str: string, n: number): string {
    return str.repeat(Math.max(0, n));
  }

  esc(str: string, startOfLine = false): string {
    const escaped = this.options.minimalEscapes
      ? str.replace(/\\(?=[!-/:-@[-`{-~]|$)/g, '\\\\').replace(/`/g, '\\`')
      : str.replace(/[`*\\~[\]]/g, '\\$&');
    let out = escapeInlineMarkup(escaped);
    if (startOfLine) {
      out = out.replace(/^[#\-*+>]/, '\\$&').replace(/^(\s*\d+)\./, '$1\\.');
    }
    return out;
  }

  quote(str: string): string {
    if (!str.includes('"')) return `"${str}"`;
    if (!str.includes("'")) return `'${str}'`;
    // Both quote characters: the parenthesized title form, or escaped double quotes.
    if (!/[()]/.test(str)) return `(${str})`;
    return `"${str.replace(/"/g, '\\"')}"`;
  }

  text(text: string, escape = true): void {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const startOfLine = this.atBlank() || Boolean(this.closed);
      this.write();
      this.append(escape ? this.esc(lines[i], startOfLine) : lines[i]);
      if (i !== lines.length - 1) this.append('\n');
    }
  }

  renderContent(parent: DocNode): void {
    parent.forEach((child, _offset, index) => {
      this.renderNode(child, parent, index);
    });
  }

  renderList(node: DocNode, delim: string, firstDelim: (i: number) => string): void {
    if (this.closed && this.closed.type === node.type) {
      this.flushClose(3);
    } else if (this.inTightList) {
      this.flushClose(1);
    }

    // A list without the attribute (older documents, lists made in the editor) is tight
    const isTight =
      typeof this.options.tightLists !== 'undefined' ? this.options.tightLists : node.attrs.tight !== false;
    const prevTight = this.inTightList;
    this.inTightList = isTight;

    node.forEach((child, _offset, i) => {
      if (i > 0 && isTight) this.flushClose(1);
      this.wrapBlock(delim, firstDelim(i), node, () => this.renderNode(child, node, i));
    });

    this.inTightList = prevTight;
  }

  renderInline(parent: DocNode): void {
    const active: Mark[] = [];
    let trailing = '';

    const progress = (node: DocNode | null, offset: number, index: number) => {
      let marks = node ? node.marks : [];
      if (node && node.type.name === 'hard_break') marks = [];

      let leading = trailing;
      trailing = '';

      if (node && node.isText && marks.some((m) => MARK_SERIALIZERS[m.type.name]?.expelEnclosingWhitespace)) {
        const m = /^(\s*)(.*?)(\s*)$/s.exec(node.text ?? '');
        if (m && (m[1] || m[3])) {
          leading += m[1];
          trailing = m[3];
          node = m[2] ? parent.type.schema.text(m[2], marks) : null;
        }
      }

      const inner = marks.length > 0 ? marks[marks.length - 1] : null;
      const noEsc = inner && MARK_SERIALIZERS[inner.type.name]?.escape === false;
      const len = marks.length - (noEsc ? 1 : 0);

      let keep = 0;
      while (keep < active.length && keep < len && active[keep].eq(marks[keep])) {
        keep++;
      }

      while (active.length > keep) {
        const closed = active.pop()!;
        const spec = MARK_SERIALIZERS[closed.type.name];
        if (spec) {
          this.text(this.evalMarkEdge(spec.close, closed, parent, index), false);
        }
      }

      if (leading) {
        this.text(leading, false);
      }

      if (node) {
        while (active.length < len) {
          const add = marks[active.length];
          active.push(add);
          const spec = MARK_SERIALIZERS[add.type.name];
          if (spec) {
            this.text(this.evalMarkEdge(spec.open, add, parent, index), false);
          }
        }
        if (noEsc && inner) {
          const spec = MARK_SERIALIZERS[inner.type.name];
          if (spec) {
            this.text(this.evalMarkEdge(spec.open, inner, parent, index), false);
            this.text(node.text ?? '', false);
            this.text(this.evalMarkEdge(spec.close, inner, parent, index + 1), false);
          }
        } else {
          this.renderNode(node, parent, index);
        }
      }
      void offset;
    };

    parent.forEach((child, offset, index) => progress(child, offset, index));
    progress(null, parent.content.size, parent.childCount);
  }

  /** Inline content of a block that cannot span lines (see {@link singleLine}). */
  private renderSingleLineInline(parent: DocNode): void {
    const old = this.singleLine;
    this.singleLine = true;
    this.renderInline(parent);
    this.singleLine = old;
  }

  private evalMarkEdge(
    edge: string | ((state: MarkdownSerializerState, mark: Mark, parent: DocNode, index: number) => string),
    mark: Mark,
    parent: DocNode,
    index: number
  ): string {
    return typeof edge === 'function' ? edge(this, mark, parent, index) : edge;
  }

  private serializeTableCellInline(cell: DocNode): string {
    const parts: string[] = [];
    cell.forEach((child, _offset, idx) => {
      if (idx > 0) parts.push('<br>');
      const sub = new MarkdownSerializerState(this.options);
      sub.singleLine = true;
      sub.renderInline(child);
      parts.push(sub.out.replace(/\|/g, '\\|').trim());
    });
    return parts.join('');
  }

  renderNode(node: DocNode, parent: DocNode, index: number): void {
    if (!this.blockRecords || !node.isBlock) {
      this.renderNodeContent(node, parent, index);
      return;
    }
    const idx = this.blockRecords.push({ from: -1, to: -1 }) - 1;
    this.pendingStarts.push(idx);
    this.renderNodeContent(node, parent, index);
    const rec = this.blockRecords[idx];
    rec.to = this.out.length;
    if (rec.from < 0) {
      // Block that wrote nothing (e.g. an empty paragraph): anchor it at the current end.
      rec.from = rec.to;
      this.pendingStarts = this.pendingStarts.filter((p) => p !== idx);
    }
  }

  private renderNodeContent(node: DocNode, parent: DocNode, index: number): void {
    switch (node.type.name) {
      case 'front_matter':
        this.write('---\n');
        this.text(String(node.attrs.yaml ?? ''), false);
        this.ensureNewLine();
        this.write('---');
        this.closeBlock(node);
        break;
      case 'toc':
        this.write('[toc]');
        this.closeBlock(node);
        break;
      case 'blockquote':
        this.wrapBlock('> ', null, node, () => this.renderContent(node));
        break;
      case 'callout': {
        const kind = String(node.attrs.kind ?? 'NOTE').toUpperCase();
        // `|label` and a title only appear when set, so plain callouts serialize as before.
        const label = String(node.attrs.label ?? '')
          .replace(/[\]\n]/g, '')
          .trim();
        // A GitHub kind would read a title back as body text: only titled kinds write one.
        const title = TITLED_CALLOUT_KINDS.has(kind)
          ? String(node.attrs.title ?? '')
              .replace(/\s+/g, ' ')
              .trim()
          : '';
        this.wrapBlock('> ', null, node, () => {
          this.write(`[!${kind}${label ? `|${label}` : ''}]${title ? ` ${title}` : ''}\n`);
          this.renderContent(node);
        });
        break;
      }
      case 'footnote_def':
        this.write(`[^${String(node.attrs.label ?? '1')}]: `);
        this.renderSingleLineInline(node);
        this.closeBlock(node);
        break;
      case 'code_block': {
        const fence = backtickString(node.textContent, 3);
        const meta = String(node.attrs.meta ?? '').trim();
        this.write(`${fence}${node.attrs.language || ''}${meta ? ` ${meta}` : ''}\n`);
        this.text(node.textContent, false);
        this.ensureNewLine();
        this.write(fence);
        this.closeBlock(node);
        break;
      }
      case 'math_block':
        this.write('$$\n');
        this.text(String(node.attrs.latex ?? ''), false);
        this.ensureNewLine();
        this.write('$$');
        this.closeBlock(node);
        break;
      case 'heading':
        this.write(`${'#'.repeat(Number(node.attrs.level) || 1)} `);
        this.renderSingleLineInline(node);
        this.closeBlock(node);
        break;
      case 'horizontal_rule':
        this.write('---');
        this.closeBlock(node);
        break;
      case 'bullet_list':
        this.renderList(node, '  ', (i) => {
          // A task item in a list that also has plain items (list_item with `checked` set)
          const checked = node.child(i).attrs.checked;
          return checked === true ? '- [x] ' : checked === false ? '- [ ] ' : '- ';
        });
        break;
      case 'ordered_list': {
        const start = Number(node.attrs.order) || 1;
        const maxW = String(start + node.childCount - 1).length;
        const space = this.repeat(' ', maxW + 2);
        this.renderList(node, space, (i) => {
          const nStr = String(start + i);
          return `${this.repeat(' ', maxW - nStr.length)}${nStr}. `;
        });
        break;
      }
      case 'list_item':
      case 'task_item':
        this.renderContent(node);
        break;
      case 'task_list':
        this.renderList(node, '  ', (i) => {
          const child = node.child(i);
          return child.attrs.checked ? '- [x] ' : '- [ ] ';
        });
        break;
      case 'paragraph':
        this.renderInline(node);
        this.closeBlock(node);
        break;
      case 'table': {
        const rows: string[][] = [];
        const aligns: Array<'left' | 'center' | 'right' | null> = [];
        node.forEach((rowNode, _off, rowIdx) => {
          const rowCells: string[] = [];
          rowNode.forEach((cellNode, _cOff, colIdx) => {
            if (rowIdx === 0) {
              aligns[colIdx] = (cellNode.attrs.align as 'left' | 'center' | 'right' | null) ?? null;
            }
            rowCells.push(this.serializeTableCellInline(cellNode));
          });
          rows.push(rowCells);
        });
        if (rows.length === 0) break;
        const header = rows[0];
        if (node.attrs.pretty) {
          // Aligned source: every column padded to its widest cell (wide CJK chars = 2 columns)
          const widths = header.map((_, c) => Math.max(3, ...rows.map((row) => displayWidth(row[c] ?? ''))));
          const line = (cells: string[]) =>
            `| ${widths.map((w, c) => padToWidth(cells[c] ?? '', w, aligns[c] ?? null)).join(' | ')} |\n`;
          this.write(line(header));
          const sepCells = widths.map((w, c) => {
            const a = aligns[c];
            if (a === 'left') return `:${'-'.repeat(w - 1)}`;
            if (a === 'center') return `:${'-'.repeat(w - 2)}:`;
            if (a === 'right') return `${'-'.repeat(w - 1)}:`;
            return '-'.repeat(w);
          });
          this.write(`| ${sepCells.join(' | ')} |\n`);
          for (let r = 1; r < rows.length; r++) this.write(line(rows[r]));
          this.closeBlock(node);
          break;
        }
        this.write(`| ${header.join(' | ')} |\n`);
        const sep = header.map((_, i) => {
          const a = aligns[i];
          if (a === 'left') return ':---';
          if (a === 'center') return ':---:';
          if (a === 'right') return '---:';
          return '---';
        });
        this.write(`| ${sep.join(' | ')} |\n`);
        for (let r = 1; r < rows.length; r++) {
          this.write(`| ${rows[r].join(' | ')} |\n`);
        }
        this.closeBlock(node);
        break;
      }
      case 'image': {
        const alt = String(node.attrs.alt ?? '');
        const src = String(node.attrs.src ?? '');
        const title = node.attrs.title ? String(node.attrs.title) : '';
        const width = node.attrs.width ? String(node.attrs.width) : '';
        const zoom = node.attrs.zoom ? String(node.attrs.zoom) : '';
        const align = node.attrs.align ? String(node.attrs.align) : '';
        // Markdown has no image alignment: an aligned image is written as <img align="…">.
        const useHtml = Boolean(node.attrs.useHtml || width || zoom || align);
        if (useHtml) {
          const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
          const attrs = [`src="${escAttr(src)}"`];
          if (alt) attrs.push(`alt="${escAttr(alt)}"`);
          if (title) attrs.push(`title="${escAttr(title)}"`);
          if (width && /^\d+$/.test(width)) {
            attrs.push(`width="${escAttr(width)}"`);
          }
          if (align) attrs.push(`align="${escAttr(align)}"`);
          const styles: string[] = [];
          if (zoom) styles.push(`zoom:${zoom}`);
          if (width && !/^\d+$/.test(width)) styles.push(`width:${width}`);
          if (styles.length > 0) {
            attrs.push(`style="${escAttr(styles.join(';'))}"`);
          }
          this.write(`<img ${attrs.join(' ')} />`);
        } else {
          const escTitle = title ? ` ${this.quote(title)}` : '';
          this.write(`![${this.esc(alt)}](${formatDestination(src)}${escTitle})`);
        }
        break;
      }
      case 'html_block':
        this.write(String(node.attrs.html ?? ''));
        this.closeBlock(node);
        break;
      case 'html_inline':
        this.write(String(node.attrs.html ?? ''));
        break;
      case 'inline_math':
        this.write(`$${String(node.attrs.latex ?? '')}$`);
        break;
      case 'footnote_ref':
        this.write(`[^${String(node.attrs.label ?? '1')}]`);
        break;
      case 'hard_break':
        for (let i = index + 1; i < parent.childCount; i++) {
          if (parent.child(i).type !== node.type) {
            this.write(this.singleLine ? '<br>' : '  \n');
            return;
          }
        }
        break;
      case 'text':
        this.text(node.text ?? '');
        break;
      default:
        if (node.isTextblock) {
          this.renderInline(node);
          this.closeBlock(node);
        } else {
          this.renderContent(node);
        }
    }
  }
}

/**
 * Serializes an immutable {@link DocNode} tree into a Markdown string.
 */
export function serializeMarkdownDoc(doc: DocNode, options: SerializeOptions = {}): string {
  const state = new MarkdownSerializerState(options);
  state.renderContent(doc);
  return state.out;
}

/** A block node of the document and the range of the Markdown output it produced. */
export interface SerializedBlock {
  /** Document position of the node (before its opening token). */
  pos: number;
  node: DocNode;
  /** Output offset where the block's text starts (after blank lines and line prefixes). */
  from: number;
  /** Output offset where the block's output ends. */
  to: number;
}

/**
 * Like {@link serializeMarkdownDoc} but also returns, for every block node in document order,
 * the output range it produced. The Markdown text is identical to `serializeMarkdownDoc`.
 * Table rows/cells are not listed (the table itself is).
 */
export function serializeMarkdownDocWithMap(
  doc: DocNode,
  options: SerializeOptions = {}
): { markdown: string; blocks: SerializedBlock[] } {
  const state = new MarkdownSerializerState(options);
  state.blockRecords = [];
  state.renderContent(doc);
  const nodes: Array<{ node: DocNode; pos: number }> = [];
  doc.descendants((node, pos) => {
    if (!node.isBlock) return false;
    nodes.push({ node, pos });
    return node.type.name !== 'table';
  });
  const records = state.blockRecords;
  const blocks: SerializedBlock[] = [];
  const n = Math.min(nodes.length, records.length);
  for (let i = 0; i < n; i++) {
    blocks.push({ pos: nodes[i].pos, node: nodes[i].node, from: records[i].from, to: records[i].to });
  }
  return { markdown: state.out, blocks };
}
