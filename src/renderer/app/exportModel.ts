/**
 * @fileoverview Builds the format-neutral {@link ExportDoc} from Markdown: parses it with the
 * editor's schema and walks the nodes, so list nesting, task states, table alignment, image sizes,
 * footnotes and code-block options come from node attributes rather than from the screen. Math and
 * diagrams are rendered from their source (blocks scrolled out of view included) and measured.
 */
import type { DocNode, Mark } from '../../core/editor';
import {
  createSlugger,
  type ExportBlock,
  type ExportDoc,
  type ExportFootnote,
  type ExportGraphic,
  type ExportImage,
  type ExportInline,
  type ExportListItem,
  type ExportMeta,
  type ExportTableCell,
  type ExportTextRun,
  type ExportTocEntry
} from '../../shared/exportModel';
import { extractFrontMatterProperty, safeLinkHref } from '../../shared/htmlSanitize';
import { t } from '../../shared/i18n';
import { parseCodeMeta, shouldShowLineNumbers, type CodeLineNumberMode } from '../editor/codeBlockMeta';
import { isDiagramLanguage, renderDiagramToSvg } from '../editor/diagrams/diagramRenderer';
import { renderMathToSvgHtml } from '../editor/math/mathjaxEngine';
import { parseMarkdown } from '../editor/markdown/parser';
import { calloutLabel, splitCalloutTitle } from '../editor/schema';
import { exportCodeLines } from './codeTokens';

export interface ExportModelDeps {
  /** Renders TeX to a measured SVG (null when it cannot be rendered). */
  renderMath?: (tex: string, display: boolean) => Promise<ExportGraphic | null>;
  /** Renders a diagram code block to a measured SVG. */
  renderDiagram?: (language: string, code: string) => Promise<ExportGraphic | null>;
  lineNumberMode?: CodeLineNumberMode;
  /** Diagram blocks render as pictures (설정 → 다이어그램). */
  diagrams?: boolean;
  /** Language names CodeMirror knows (for the "code" line-number mode). */
  isKnownLanguage?: (language: string) => boolean;
}

/** `\newpage`, `\pagebreak`, `<!-- pagebreak -->`, `<div style="page-break-before: always">`. */
const PAGE_BREAK_TEXT = /^\s*\\(newpage|pagebreak|clearpage)\s*$/;
const PAGE_BREAK_HTML =
  /^\s*(<!--\s*(page-?break|newpage)\s*-->|<(div|p|hr)[^>]*(page-break-(before|after)|break-(before|after))\s*:\s*(always|page)[^>]*>\s*(<\/(div|p)>)?)\s*$/i;

export function isPageBreakHtml(html: string): boolean {
  return PAGE_BREAK_HTML.test(html);
}

function parseImageSize(image: ExportImage, width: unknown, zoom: unknown): void {
  const w = String(width ?? '').trim();
  let m: RegExpExecArray | null;
  if ((m = /^(\d+(?:\.\d+)?)(px)?$/i.exec(w))) image.widthPx = Number(m[1]);
  else if ((m = /^(\d+(?:\.\d+)?)%$/.exec(w))) image.widthPercent = Math.min(100, Number(m[1]));
  const z = String(zoom ?? '').trim();
  if ((m = /^(\d+(?:\.\d+)?)%$/.exec(z))) image.zoom = Number(m[1]) / 100;
  else if ((m = /^(\d*\.?\d+)$/.exec(z))) image.zoom = Number(m[1]);
}

/** Visible text of an HTML snippet (inline HTML is not reproduced in Word, its text is kept). */
function htmlToText(html: string): string {
  if (typeof DOMParser === 'undefined') return html.replace(/<[^>]*>/g, '');
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  doc.querySelectorAll('script,style,template').forEach((n) => n.remove());
  doc.querySelectorAll('br').forEach((n) => n.replaceWith('\n'));
  doc.querySelectorAll('p,div,li,tr,h1,h2,h3,h4,h5,h6').forEach((n) => n.append('\n'));
  return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

function sameFormat(a: ExportTextRun, b: ExportTextRun): boolean {
  const keys: (keyof ExportTextRun)[] = [
    'bold',
    'italic',
    'underline',
    'strike',
    'highlight',
    'sup',
    'sub',
    'code',
    'href',
    'color',
    'bolder',
    'slanted'
  ];
  return keys.every((k) => (a[k] ?? undefined) === (b[k] ?? undefined));
}

/** Joins neighbouring text runs that share every format. */
export function mergeRuns(content: ExportInline[]): ExportInline[] {
  const out: ExportInline[] = [];
  for (const item of content) {
    const prev = out[out.length - 1];
    if (item.type === 'text' && prev?.type === 'text' && sameFormat(prev, item)) {
      out[out.length - 1] = { ...prev, text: prev.text + item.text };
    } else if (item.type !== 'text' || item.text) {
      out.push(item);
    }
  }
  return out;
}

function runFromMarks(text: string, marks: readonly Mark[]): ExportTextRun {
  const run: ExportTextRun = { type: 'text', text };
  for (const mark of marks) {
    switch (mark.type.name) {
      case 'strong':
        run.bold = true;
        break;
      case 'em':
        run.italic = true;
        break;
      case 'underline':
        run.underline = true;
        break;
      case 'strike':
        run.strike = true;
        break;
      case 'highlight':
        run.highlight = true;
        break;
      case 'sup':
        run.sup = true;
        break;
      case 'sub':
        run.sub = true;
        break;
      case 'code':
        run.code = true;
        break;
      case 'link': {
        const href = safeLinkHref(String(mark.attrs.href ?? ''));
        if (href) run.href = href;
        break;
      }
    }
  }
  return run;
}

function children(node: DocNode): DocNode[] {
  const out: DocNode[] = [];
  node.forEach((child) => out.push(child));
  return out;
}

class ExportWalker {
  private readonly slug = createSlugger();
  private readonly headingIds = new Map<DocNode, string>();
  private readonly toc: ExportTocEntry[] = [];
  private readonly footnoteDefs = new Map<string, DocNode>();
  private readonly footnoteOrder: string[] = [];

  constructor(
    private readonly doc: DocNode,
    private readonly deps: ExportModelDeps
  ) {
    doc.descendants((node) => {
      if (node.type.name === 'heading') {
        const text = node.textContent.trim();
        const id = this.slug(text);
        this.headingIds.set(node, id);
        this.toc.push({ level: Number(node.attrs.level) || 1, id, text });
      } else if (node.type.name === 'footnote_def') {
        const label = String(node.attrs.label ?? '');
        if (!this.footnoteDefs.has(label)) this.footnoteDefs.set(label, node);
      }
      return true;
    });
  }

  async blocks(): Promise<ExportBlock[]> {
    return this.blockList(children(this.doc));
  }

  async footnotes(): Promise<ExportFootnote[]> {
    const out: ExportFootnote[] = [];
    // Footnotes may reference other footnotes: keep going while the list grows.
    for (let i = 0; i < this.footnoteOrder.length; i++) {
      const label = this.footnoteOrder[i];
      const def = this.footnoteDefs.get(label);
      out.push({ label, content: def ? await this.inline(def) : [{ type: 'text', text: label }] });
    }
    return out;
  }

  /** Definitions never referenced from the text (shown at the end so nothing is lost). */
  unreferencedFootnotes(): DocNode[] {
    return [...this.footnoteDefs.entries()].filter(([l]) => !this.footnoteOrder.includes(l)).map(([, n]) => n);
  }

  async blockList(nodes: DocNode[]): Promise<ExportBlock[]> {
    const out: ExportBlock[] = [];
    for (const node of nodes) {
      const block = await this.block(node);
      if (Array.isArray(block)) out.push(...block);
      else if (block) out.push(block);
    }
    return out;
  }

  private async block(node: DocNode): Promise<ExportBlock | ExportBlock[] | null> {
    const name = node.type.name;
    switch (name) {
      case 'front_matter':
      case 'footnote_def':
        return null;
      case 'toc':
        return { type: 'toc', title: t('toc.title'), entries: this.toc };
      case 'paragraph': {
        if (PAGE_BREAK_TEXT.test(node.textContent) && node.childCount <= 1) return { type: 'pageBreak' };
        const content = await this.inline(node);
        const block: ExportBlock = { type: 'paragraph', content };
        const images = node.childCount === 1 && node.firstChild?.type.name === 'image' ? node.firstChild : null;
        if (images) block.align = (images.attrs.align as 'left' | 'center' | 'right' | null) ?? 'center';
        return block;
      }
      case 'heading':
        return {
          type: 'heading',
          level: Math.min(6, Math.max(1, Number(node.attrs.level) || 1)),
          id: this.headingIds.get(node) ?? this.slug(node.textContent),
          content: await this.inline(node)
        };
      case 'blockquote':
        return { type: 'quote', blocks: await this.blockList(children(node)) };
      case 'callout': {
        const kind = String(node.attrs.kind ?? 'NOTE').toUpperCase();
        const label = String(node.attrs.label ?? '').trim();
        const { heading, ref } = splitCalloutTitle(String(node.attrs.title ?? ''));
        return {
          type: 'callout',
          kind,
          title: label || calloutLabel(kind),
          ...(heading ? { heading } : {}),
          ...(ref ? { reference: ref } : {}),
          blocks: await this.blockList(children(node))
        };
      }
      case 'horizontal_rule':
        return { type: 'hr' };
      case 'code_block':
        return this.code(node);
      case 'math_block': {
        const tex = String(node.attrs.latex ?? '');
        const graphic = this.deps.renderMath ? await this.deps.renderMath(tex, true) : null;
        return { type: 'math', graphic, tex };
      }
      case 'bullet_list':
      case 'ordered_list':
      case 'task_list':
        return this.list(node);
      case 'table':
        return this.table(node);
      case 'html_block': {
        const html = String(node.attrs.html ?? '');
        if (isPageBreakHtml(html)) return { type: 'pageBreak' };
        const text = htmlToText(html);
        if (!text) return null;
        return text.split(/\n{2,}/).map((para) => ({
          type: 'paragraph' as const,
          content: para
            .split('\n')
            .flatMap((line, i): ExportInline[] =>
              i === 0 ? [{ type: 'text', text: line }] : [{ type: 'break' }, { type: 'text', text: line }]
            )
        }));
      }
      default:
        if (node.isTextblock) return { type: 'paragraph', content: await this.inline(node) };
        if (node.childCount > 0) return this.blockList(children(node));
        return null;
    }
  }

  private async code(node: DocNode): Promise<ExportBlock> {
    const language = String(node.attrs.language ?? '');
    const source = node.textContent;
    const diagrams = this.deps.diagrams ?? true;
    if (diagrams && isDiagramLanguage(language)) {
      const graphic = this.deps.renderDiagram ? await this.deps.renderDiagram(language, source) : null;
      return { type: 'diagram', graphic, language, source };
    }
    const meta = parseCodeMeta(String(node.attrs.meta ?? ''));
    const known = this.deps.isKnownLanguage ? this.deps.isKnownLanguage(language) : Boolean(language);
    const lineNumbers = shouldShowLineNumbers(
      { mode: this.deps.lineNumberMode ?? 'code', recognizedLanguage: known, isDiagram: false },
      meta
    );
    return {
      type: 'code',
      language,
      title: meta.title,
      lineNumbers,
      start: meta.start,
      lines: await exportCodeLines(source, language, meta.highlight)
    };
  }

  private async list(node: DocNode): Promise<ExportBlock> {
    const items: ExportListItem[] = [];
    for (const item of children(node)) {
      const raw = item.attrs.checked;
      const checked = raw === null || raw === undefined ? null : Boolean(raw);
      items.push({ checked, blocks: await this.blockList(children(item)) });
    }
    return {
      type: 'list',
      ordered: node.type.name === 'ordered_list',
      start: Number(node.attrs.order) || 1,
      tight: node.attrs.tight !== false,
      items
    };
  }

  private async table(node: DocNode): Promise<ExportBlock> {
    const rows: ExportTableCell[][] = [];
    for (const row of children(node)) {
      const cells: ExportTableCell[] = [];
      for (const cell of children(row)) {
        const align = cell.attrs.align;
        cells.push({
          header: cell.type.name === 'table_header',
          align: align === 'left' || align === 'center' || align === 'right' ? align : null,
          colspan: Math.max(1, Number(cell.attrs.colspan) || 1),
          rowspan: Math.max(1, Number(cell.attrs.rowspan) || 1),
          blocks: await this.blockList(children(cell))
        });
      }
      rows.push(cells);
    }
    return { type: 'table', rows };
  }

  async inline(node: DocNode): Promise<ExportInline[]> {
    const out: ExportInline[] = [];
    for (const child of children(node)) {
      const name = child.type.name;
      if (child.isText) {
        out.push(runFromMarks(child.text ?? '', child.marks));
      } else if (name === 'hard_break') {
        out.push({ type: 'break' });
      } else if (name === 'image') {
        const image: ExportImage = {
          src: String(child.attrs.src ?? ''),
          alt: String(child.attrs.alt ?? ''),
          ...(child.attrs.title ? { title: String(child.attrs.title) } : {})
        };
        parseImageSize(image, child.attrs.width, child.attrs.zoom);
        out.push({ type: 'image', image });
      } else if (name === 'inline_math') {
        const tex = String(child.attrs.latex ?? '');
        const graphic = this.deps.renderMath ? await this.deps.renderMath(tex, false) : null;
        out.push(graphic ? { type: 'math', graphic } : { type: 'text', text: `$${tex}$`, code: true });
      } else if (name === 'footnote_ref') {
        const label = String(child.attrs.label ?? '');
        if (this.footnoteDefs.has(label)) {
          if (!this.footnoteOrder.includes(label)) this.footnoteOrder.push(label);
          out.push({ type: 'footnoteRef', label });
        } else {
          out.push({ type: 'text', text: `[^${label}]` });
        }
      } else if (name === 'html_inline') {
        const html = String(child.attrs.html ?? '');
        if (/^<br\s*\/?>$/i.test(html.trim())) out.push({ type: 'break' });
        else {
          const text = htmlToText(html);
          if (text) out.push(runFromMarks(text, child.marks));
        }
      } else if (child.isInline) {
        out.push(...(await this.inline(child)));
      }
    }
    return mergeRuns(out);
  }
}

function frontMatterMeta(markdown: string): ExportMeta {
  const meta: ExportMeta = {};
  for (const key of ['title', 'author', 'subject', 'keywords', 'description'] as const) {
    const value = extractFrontMatterProperty(markdown, key);
    // A cover title may be split into lines with `|` (study style); metadata reads it as one line.
    if (value) meta[key] = key === 'title' ? value.replace(/\s*\|\s*/g, ' ') : value;
  }
  return meta;
}

/** Builds the export model of a Markdown document. */
export async function buildExportDoc(markdown: string, title: string, deps: ExportModelDeps = {}): Promise<ExportDoc> {
  const doc = parseMarkdown(markdown);
  const walker = new ExportWalker(doc, deps);
  const blocks = await walker.blocks();
  const footnotes = await walker.footnotes();
  const orphans = walker.unreferencedFootnotes();
  for (const def of orphans) {
    const content = await walker.inline(def);
    blocks.push({
      type: 'paragraph',
      content: [{ type: 'text', text: `[${String(def.attrs.label ?? '')}] ` }, ...content]
    });
  }
  return { title: title.replace(/\.[^.]+$/, ''), meta: frontMatterMeta(markdown), blocks, footnotes };
}

// ---------------------------------------------------------------------------
// Graphics (browser only)
// ---------------------------------------------------------------------------

/** px per `ex` for MathJax output measured at 16px (MathJax's ex factor is 0.5em). */
const EX_PX = 8;

function lengthPx(value: string | null): number {
  if (!value) return 0;
  const m = /^(-?\d*\.?\d+)(ex|em|px|pt)?$/.exec(value.trim());
  if (!m) return 0;
  const n = Number(m[1]);
  switch (m[2]) {
    case 'ex':
      return n * EX_PX;
    case 'em':
      return n * 16;
    case 'pt':
      return (n * 96) / 72;
    default:
      return n;
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** How far a MathJax SVG reaches below the baseline (`vertical-align: -0.566ex`), in px. */
function descentOf(svg: SVGSVGElement): number {
  return Math.max(0, -lengthPx(/vertical-align:\s*([^;]+)/.exec(svg.getAttribute('style') ?? '')?.[1] ?? null));
}

/**
 * Joins the pieces MathJax 4 draws a breakable inline formula as (one `<svg>` per segment) into
 * one SVG, each piece placed where the browser drew it.
 */
function joinSvgPieces(pieces: SVGSVGElement[], alt: string): ExportGraphic | null {
  const rects = pieces.map((p) => p.getBoundingClientRect());
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const width = round2(Math.max(...rects.map((r) => r.right)) - left);
  const height = round2(Math.max(...rects.map((r) => r.bottom)) - top);
  if (!(width > 0) || !(height > 0)) return null;
  const serializer = new XMLSerializer();
  const parts = pieces.map((piece, i) => {
    const r = rects[i];
    const vb = piece.viewBox?.baseVal;
    const inner = Array.from(piece.childNodes)
      .map((n) => serializer.serializeToString(n))
      .join('');
    const fit =
      vb && vb.width > 0 && vb.height > 0
        ? ` scale(${r.width / vb.width} ${r.height / vb.height}) translate(${-vb.x} ${-vb.y})`
        : '';
    return `<g transform="translate(${round2(r.left - left)} ${round2(r.top - top)})${fit}">${inner}</g>`;
  });
  const baseline = rects[0].bottom - descentOf(pieces[0]);
  const descent = round2(Math.max(0, top + height - baseline));
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="color:#000000">` +
    `${parts.join('')}</svg>`;
  return {
    svg: svg.replace(/currentColor/g, '#000000'),
    width,
    height,
    ...(descent ? { descent } : {}),
    alt
  };
}

/**
 * Measures `markup` (which holds an `<svg>`, or several for a broken inline formula) in a hidden
 * host with black text, and returns a standalone SVG with explicit pixel size and no `currentColor`.
 * SVGs sized relative to their container (mermaid's `width="100%"`) get their natural size.
 */
export function measureSvg(markup: string, alt: string): ExportGraphic | null {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText =
    'position:absolute;left:-100000px;top:0;width:1000px;font-size:16px;line-height:normal;color:#000;background:#fff;visibility:hidden';
  host.innerHTML = markup;
  document.body.appendChild(host);
  try {
    const pieces = Array.from(host.querySelectorAll('svg')).filter((s) => !s.parentElement?.closest('svg'));
    if (pieces.length === 0) return null;
    pieces.forEach((p) => p.style.removeProperty('max-width'));
    if (pieces.length > 1) return joinSvgPieces(pieces, alt);
    const svg = pieces[0];
    const viewBox = svg.viewBox?.baseVal;
    const widthAttr = svg.getAttribute('width') ?? '';
    const relative = !widthAttr || widthAttr.includes('%');
    let width: number;
    let height: number;
    if (relative && viewBox && viewBox.width > 0 && viewBox.height > 0) {
      width = viewBox.width;
      height = viewBox.height;
    } else {
      const rect = svg.getBoundingClientRect();
      width = rect.width || lengthPx(widthAttr) || viewBox?.width || 0;
      height = rect.height || lengthPx(svg.getAttribute('height')) || viewBox?.height || 0;
    }
    if (!width || !height) return null;
    width = round2(width);
    height = round2(height);
    const descent = descentOf(svg);
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    clone.setAttribute('width', String(width));
    clone.setAttribute('height', String(height));
    clone.style.removeProperty('vertical-align');
    clone.style.removeProperty('max-width');
    clone.style.color = '#000000';
    const text = new XMLSerializer().serializeToString(clone).replace(/currentColor/g, '#000000');
    return {
      svg: text,
      width,
      height,
      ...(descent ? { descent: round2(descent) } : {}),
      alt,
      ...(/<foreignObject/i.test(text) ? { rasterOnly: true } : {})
    };
  } finally {
    host.remove();
  }
}

/** Default graphic renderers: MathJax and the diagram engine, measured in the live document. */
export const browserGraphics: Required<Pick<ExportModelDeps, 'renderMath' | 'renderDiagram'>> = {
  async renderMath(tex, display) {
    const res = await renderMathToSvgHtml(tex, display);
    if (res.error || !/<svg/i.test(res.html)) return null;
    return measureSvg(res.html, tex);
  },
  async renderDiagram(language, code) {
    const res = await renderDiagramToSvg(language, code, 'default');
    if (res.error || !/<svg/i.test(res.svg)) return null;
    return measureSvg(res.svg, code);
  }
};
