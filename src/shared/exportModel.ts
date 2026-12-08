/**
 * @fileoverview The document model handed from the renderer to the main process for export
 * (DOCX), and the per-format export options (paper, margins, fonts, …) with their validation.
 *
 * The renderer builds an {@link ExportDoc} from the editor's document model, so structure (lists,
 * tables, footnotes, code options) comes from node attributes, not from measuring the screen.
 * Everything here is plain JSON so it crosses IPC unchanged.
 */

// ---------------------------------------------------------------------------
// Document model
// ---------------------------------------------------------------------------

/** A run of text with one set of character formats. */
export interface ExportTextRun {
  type: 'text';
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  highlight?: boolean;
  sup?: boolean;
  sub?: boolean;
  /** Inline code. */
  code?: boolean;
  /** Link target (external URL, or `#heading-id` inside the document). */
  href?: string;
  /** Text colour as `#rrggbb` (syntax-highlighted code). */
  color?: string;
  /** The same colour as a CSS value that themes can override (`var(--cm-keyword, #770088)`); HTML only. */
  cssColor?: string;
  bolder?: boolean;
  /** Italic from syntax highlighting (code only). */
  slanted?: boolean;
}

/** An SVG graphic (math or diagram) measured in CSS pixels. `png` is filled in by the main process. */
export interface ExportGraphic {
  svg: string;
  width: number;
  height: number;
  /** Distance the graphic sits below the text baseline, in CSS pixels (inline math). */
  descent?: number;
  alt: string;
  /** SVG uses HTML labels (`foreignObject`) that Word cannot draw: embed the PNG only. */
  rasterOnly?: boolean;
  /** Base64 PNG rendering of `svg` (main process). */
  png?: string;
}

export interface ExportImage {
  /** Source as written in the Markdown (relative path, URL, data URI). */
  src: string;
  alt: string;
  title?: string;
  /** Width in CSS pixels (from `width="300"` / `width:300px`). */
  widthPx?: number;
  /** Width as a share of the text column (from `width:50%`). */
  widthPercent?: number;
  /** `zoom:50%` from Typora-style images. */
  zoom?: number;
}

export type ExportInline =
  | ExportTextRun
  | { type: 'break' }
  | { type: 'footnoteRef'; label: string }
  | { type: 'image'; image: ExportImage }
  | { type: 'math'; graphic: ExportGraphic };

export type BlockAlign = 'left' | 'center' | 'right';

export interface ExportListItem {
  /** `true` / `false` for a task item, `null` for a plain item. */
  checked: boolean | null;
  blocks: ExportBlock[];
}

export interface ExportTableCell {
  header: boolean;
  align: BlockAlign | null;
  colspan: number;
  rowspan: number;
  blocks: ExportBlock[];
}

export interface ExportCodeLine {
  runs: ExportTextRun[];
  highlighted: boolean;
}

export interface ExportTocEntry {
  level: number;
  id: string;
  text: string;
}

export type ExportBlock =
  | { type: 'heading'; level: number; id: string; content: ExportInline[] }
  | { type: 'paragraph'; content: ExportInline[]; align?: BlockAlign }
  | { type: 'list'; ordered: boolean; start: number; tight: boolean; items: ExportListItem[] }
  | { type: 'table'; rows: ExportTableCell[][] }
  | {
      type: 'code';
      language: string;
      title: string | null;
      lineNumbers: boolean;
      start: number;
      lines: ExportCodeLine[];
    }
  | { type: 'quote'; blocks: ExportBlock[] }
  | {
      type: 'callout';
      kind: string;
      /** Badge text: the custom `[!KIND|label]` or the localized kind name. */
      title: string;
      /** Card title of the study-note kinds (`[!SUMMARY] heading`), '' when none. */
      heading?: string;
      /** Section reference shown at the top right (`§1.3`), '' when none. */
      reference?: string;
      blocks: ExportBlock[];
    }
  | { type: 'hr' }
  | { type: 'toc'; title: string; entries: ExportTocEntry[] }
  | { type: 'math'; graphic: ExportGraphic | null; tex: string }
  | { type: 'diagram'; graphic: ExportGraphic | null; language: string; source: string }
  | { type: 'pageBreak' };

export interface ExportMeta {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  description?: string;
  /** Document style the export is laid out with (absent = default). */
  docStyle?: DocStyle;
}

export interface ExportFootnote {
  label: string;
  content: ExportInline[];
}

export interface ExportDoc {
  title: string;
  meta: ExportMeta;
  blocks: ExportBlock[];
  /** Footnote definitions in the order they are first referenced. */
  footnotes: ExportFootnote[];
}

// ---------------------------------------------------------------------------
// Page setup
// ---------------------------------------------------------------------------

export const PAPER_SIZES = ['A4', 'A3', 'A5', 'B4', 'B5', 'Letter', 'Legal', 'Tabloid', 'custom'] as const;
export type PaperSize = (typeof PAPER_SIZES)[number];

/** Portrait width × height in millimetres. B4/B5 are the JIS sizes used by Korean and Japanese printers. */
export const PAPER_MM: Record<Exclude<PaperSize, 'custom'>, readonly [number, number]> = {
  A4: [210, 297],
  A3: [297, 420],
  A5: [148, 210],
  B4: [257, 364],
  B5: [182, 257],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6],
  Tabloid: [279.4, 431.8]
};

export const MARGIN_PRESETS = ['normal', 'narrow', 'moderate', 'wide', 'custom'] as const;
export type MarginPreset = (typeof MARGIN_PRESETS)[number];

export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Margins in millimetres (Word's presets). */
export const MARGIN_MM: Record<Exclude<MarginPreset, 'custom'>, Margins> = {
  normal: { top: 25.4, right: 25.4, bottom: 25.4, left: 25.4 },
  narrow: { top: 12.7, right: 12.7, bottom: 12.7, left: 12.7 },
  moderate: { top: 25.4, right: 19.05, bottom: 25.4, left: 19.05 },
  wide: { top: 25.4, right: 50.8, bottom: 25.4, left: 50.8 }
};

export interface PageSetup {
  paper: PaperSize;
  /** Used when `paper` is 'custom' (millimetres, portrait). */
  customWidthMm: number;
  customHeightMm: number;
  orientation: 'portrait' | 'landscape';
  margins: MarginPreset;
  /** Used when `margins` is 'custom'. */
  customMarginsMm: Margins;
}

/** Page width × height in millimetres, orientation applied. */
export function pageSizeMm(page: PageSetup): { width: number; height: number } {
  const [w, h] = page.paper === 'custom' ? [page.customWidthMm, page.customHeightMm] : PAPER_MM[page.paper];
  const portrait = { width: Math.min(w, h), height: Math.max(w, h) };
  return page.orientation === 'landscape' ? { width: portrait.height, height: portrait.width } : portrait;
}

export function pageMarginsMm(page: PageSetup): Margins {
  return page.margins === 'custom' ? page.customMarginsMm : MARGIN_MM[page.margins];
}

/** Width of the text column in millimetres. */
export function contentWidthMm(page: PageSetup): number {
  const { width } = pageSizeMm(page);
  const m = pageMarginsMm(page);
  return Math.max(20, width - m.left - m.right);
}

// ---------------------------------------------------------------------------
// Export options
// ---------------------------------------------------------------------------

export type ExportThemeMode = 'light' | 'current';

/** Document styles (see `docStyle.ts`): a layout layer on top of the colour theme. */
export const DOC_STYLES = ['default', 'study'] as const;
export type DocStyle = (typeof DOC_STYLES)[number];
/** Export option: `current` follows the document (front matter `style:`) or the app setting. */
export type DocStyleMode = 'current' | DocStyle;
const DOC_STYLE_MODES: readonly DocStyleMode[] = ['current', ...DOC_STYLES];

/** Reads a document style name; anything unknown is null. */
export function parseDocStyle(value: unknown): DocStyle | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  return (DOC_STYLES as readonly string[]).includes(v) ? (v as DocStyle) : null;
}
export type PdfHeaderFooter = 'none' | 'pageNumber' | 'titleAndPage';

export interface PdfExportOptions {
  page: PageSetup;
  /** Percent, 50–200. */
  scale: number;
  headerFooter: PdfHeaderFooter;
  theme: ExportThemeMode;
  printBackground: boolean;
  /** Start every level-1 heading on a new page. */
  h1PageBreak: boolean;
  docStyle: DocStyleMode;
}

export interface DocxExportOptions {
  page: PageSetup;
  /** Latin text font. */
  font: string;
  /** Korean / CJK text font. */
  eastAsiaFont: string;
  codeFont: string;
  /** Body size in points. */
  fontSize: number;
  pageNumbers: boolean;
  /** 'builtin' = the app's own editable DOCX; 'pandoc' = the external Pandoc converter. */
  engine: 'builtin' | 'pandoc';
  docStyle: DocStyleMode;
}

export interface HtmlExportOptions {
  theme: ExportThemeMode;
  /** Embed the document font files as data URIs so the page looks the same on other computers. */
  embedFonts: boolean;
  docStyle: DocStyleMode;
}

export interface ExportOptions {
  pdf: PdfExportOptions;
  docx: DocxExportOptions;
  html: HtmlExportOptions;
}

export const DEFAULT_PAGE_SETUP: PageSetup = {
  paper: 'A4',
  customWidthMm: 210,
  customHeightMm: 297,
  orientation: 'portrait',
  margins: 'normal',
  customMarginsMm: { top: 20, right: 20, bottom: 20, left: 20 }
};

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  pdf: {
    page: { ...DEFAULT_PAGE_SETUP, margins: 'moderate' },
    scale: 100,
    headerFooter: 'pageNumber',
    theme: 'light',
    printBackground: true,
    h1PageBreak: false,
    docStyle: 'current'
  },
  docx: {
    page: DEFAULT_PAGE_SETUP,
    font: 'Calibri',
    eastAsiaFont: '맑은 고딕',
    codeFont: 'Consolas',
    fontSize: 11,
    pageNumbers: true,
    engine: 'builtin',
    docStyle: 'current'
  },
  html: { theme: 'current', embedFonts: true, docStyle: 'current' }
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function num(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n * 100) / 100));
}

function pick<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

/** A font family name safe to write into CSS / OOXML (no quotes, braces or control characters). */
function fontName(v: unknown, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  const s = v.trim();
  return s && s.length <= 64 && !/["'<>;{}\\\u0000-\u001f]/.test(s) ? s : fallback;
}

export function normalizePageSetup(raw: unknown, fallback: PageSetup = DEFAULT_PAGE_SETUP): PageSetup {
  const r = isObj(raw) ? raw : {};
  const m = isObj(r.customMarginsMm) ? r.customMarginsMm : {};
  const fm = fallback.customMarginsMm;
  return {
    paper: pick(r.paper, PAPER_SIZES, fallback.paper),
    customWidthMm: num(r.customWidthMm, fallback.customWidthMm, 50, 1200),
    customHeightMm: num(r.customHeightMm, fallback.customHeightMm, 50, 1200),
    orientation: pick(r.orientation, ['portrait', 'landscape'] as const, fallback.orientation),
    margins: pick(r.margins, MARGIN_PRESETS, fallback.margins),
    customMarginsMm: {
      top: num(m.top, fm.top, 0, 100),
      right: num(m.right, fm.right, 0, 100),
      bottom: num(m.bottom, fm.bottom, 0, 100),
      left: num(m.left, fm.left, 0, 100)
    }
  };
}

/** Repairs export options read from settings.json (unknown values fall back to the defaults). */
export function normalizeExportOptions(raw: unknown): ExportOptions {
  const r = isObj(raw) ? raw : {};
  const pdf = isObj(r.pdf) ? r.pdf : {};
  const docx = isObj(r.docx) ? r.docx : {};
  const html = isObj(r.html) ? r.html : {};
  const d = DEFAULT_EXPORT_OPTIONS;
  return {
    pdf: {
      page: normalizePageSetup(pdf.page, d.pdf.page),
      scale: num(pdf.scale, d.pdf.scale, 50, 200),
      headerFooter: pick(pdf.headerFooter, ['none', 'pageNumber', 'titleAndPage'] as const, d.pdf.headerFooter),
      theme: pick(pdf.theme, ['light', 'current'] as const, d.pdf.theme),
      printBackground: bool(pdf.printBackground, d.pdf.printBackground),
      h1PageBreak: bool(pdf.h1PageBreak, d.pdf.h1PageBreak),
      docStyle: pick(pdf.docStyle, DOC_STYLE_MODES, d.pdf.docStyle)
    },
    docx: {
      page: normalizePageSetup(docx.page, d.docx.page),
      font: fontName(docx.font, d.docx.font),
      eastAsiaFont: fontName(docx.eastAsiaFont, d.docx.eastAsiaFont),
      codeFont: fontName(docx.codeFont, d.docx.codeFont),
      fontSize: num(docx.fontSize, d.docx.fontSize, 6, 36),
      pageNumbers: bool(docx.pageNumbers, d.docx.pageNumbers),
      engine: pick(docx.engine, ['builtin', 'pandoc'] as const, d.docx.engine),
      docStyle: pick(docx.docStyle, DOC_STYLE_MODES, d.docx.docStyle)
    },
    html: {
      theme: pick(html.theme, ['light', 'current'] as const, d.html.theme),
      embedFonts: bool(html.embedFonts, d.html.embedFonts),
      docStyle: pick(html.docStyle, DOC_STYLE_MODES, d.html.docStyle)
    }
  };
}

/** Makes a heading's anchor id from its text: lowercase, spaces to `-`, Hangul and letters kept. */
export function slugify(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || 'section';
}

/** Gives each slug a unique id (`intro`, `intro-1`, `intro-2`, …), like GitHub. */
export function createSlugger(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text: string) => {
    const base = slugify(text);
    const n = seen.get(base);
    if (n === undefined) {
      seen.set(base, 0);
      return base;
    }
    let next = n + 1;
    while (seen.has(`${base}-${next}`)) next++;
    seen.set(base, next);
    seen.set(`${base}-${next}`, 0);
    return `${base}-${next}`;
  };
}
