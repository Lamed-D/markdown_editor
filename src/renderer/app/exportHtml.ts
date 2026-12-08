/**
 * @fileoverview Turns the rendered editor surface into standalone / clipboard HTML (export, copy
 * as HTML, copy to Word, copy without theme), and into the print document the PDF export renders.
 */
import type {
  DocStyle,
  ExportCodeLine,
  ExportTextRun,
  HtmlExportOptions,
  PdfExportOptions
} from '../../shared/exportModel';
import { parseDocStyle } from '../../shared/exportModel';
import { createSlugger, slugify } from '../../shared/exportModel';
import { getLocale, t } from '../../shared/i18n';
import { parseCodeMeta } from '../editor/codeBlockMeta';
import { isDiagramLanguage, renderDiagramToSvg } from '../editor/diagrams/diagramRenderer';
import { parseMarkdown } from '../editor/markdown/parser';
import { areDiagramsRendered } from '../editor/nodeviews/codeBlockView';
import { exportCodeLines } from './codeTokens';
import { isPageBreakHtml } from './exportModel';
import { escapeHtml } from './util';

/** Editor-only UI that must never leak into exported HTML / copied HTML. */
const EDITOR_ONLY_SELECTORS = [
  '.pm-md-meta',
  '.pm-table-toolbar',
  '.pm-image-actions',
  '.pm-image-resize-handle',
  '.pm-html-block-header',
  '.pm-fences-header',
  '.pm-fences-footer',
  '.pm-fences-title',
  '.pm-mathblock-editor',
  '.pm-inline-math-editor',
  '.pm-marker-widget',
  '[data-marker-widget]',
  'input.pm-fences-lang-input',
  // The study cover lives in the front matter box; only the standalone export lifts it out.
  '.pm-cover'
];

/** A code block as the export model sees it, in document order (see {@link codeBlocksFromMarkdown}). */
export interface ExportCodeBlock {
  language: string;
  source: string;
  lines: ExportCodeLine[];
  /** Diagram SVG rendered for export (light theme), when the block is a diagram. */
  diagramSvg?: string;
}

export interface CleanOptions {
  /** Highlighted lines of every code block, in document order; the DOM text is used when absent. */
  codeBlocks?: ExportCodeBlock[];
}

function codeRunHtml(run: ExportTextRun): string {
  const style: string[] = [];
  if (run.cssColor || run.color) style.push(`color:${run.cssColor ?? run.color}`);
  if (run.bolder) style.push('font-weight:bold');
  if (run.slanted) style.push('font-style:italic');
  const text = escapeHtml(run.text);
  return style.length ? `<span style="${escapeHtml(style.join(';'))}">${text}</span>` : text;
}

/** Strips editing chrome and replaces live CodeMirror hosts with static <pre><code>. */
export function cleanExportFragment(root: HTMLElement, options: CleanOptions = {}): HTMLElement {
  const fences = Array.from(root.querySelectorAll('.pm-fences'));
  // Only trust the model when it lines up with what is on screen.
  const blocks = options.codeBlocks && options.codeBlocks.length === fences.length ? options.codeBlocks : null;
  fences.forEach((fence, index) => {
    const el = fence as HTMLElement;
    const model = blocks?.[index];
    const lang = el.getAttribute('data-language') ?? '';
    const title = parseCodeMeta(el.getAttribute('data-meta')).title;
    if (title) {
      // `title="fib.py"` → caption right above the block (survives 테마 스타일 없이 복사 as a <div>).
      const caption = document.createElement('div');
      caption.className = 'md-code-title';
      caption.textContent = title;
      el.before(caption);
    }
    const preview = el.querySelector('.pm-diagram-preview');
    const diagramHtml = model?.diagramSvg ?? (preview && preview.innerHTML.trim() ? preview.innerHTML : '');
    if (diagramHtml && el.classList.contains('pm-diagram-block')) {
      const fig = document.createElement('figure');
      fig.className = 'md-diagram';
      fig.innerHTML = diagramHtml;
      el.replaceWith(fig);
      return;
    }
    const domLines = Array.from(el.querySelectorAll('.cm-line'));
    const lineCount = model ? model.lines.length : domLines.length;
    const numbered = el.classList.contains('pm-fences-numbered');
    const highlighted = model
      ? model.lines.some((l) => l.highlighted)
      : domLines.some((l) => l.classList.contains('cm-hl-line'));
    const lineHtml = (i: number) =>
      model ? model.lines[i].runs.map(codeRunHtml).join('') : escapeHtml(domLines[i].textContent ?? '');
    const isHighlighted = (i: number) =>
      model ? model.lines[i].highlighted : domLines[i].classList.contains('cm-hl-line');
    const pre = document.createElement('pre');
    const codeEl = document.createElement('code');
    if (lang) codeEl.className = `language-${lang}`;
    if (numbered || highlighted) {
      // One span per line so numbers (CSS counter, never part of the copied text) and
      // `{2,4-6}` highlights survive export.
      pre.className = numbered ? 'md-code md-code-numbered' : 'md-code';
      if (numbered) {
        const start = parseCodeMeta(el.getAttribute('data-meta')).start;
        if (start !== 1) pre.style.setProperty('counter-reset', `md-line ${start - 1}`);
      }
      const parts: string[] = [];
      for (let i = 0; i < lineCount; i++) {
        parts.push(`<span class="${isHighlighted(i) ? 'line highlighted' : 'line'}">${lineHtml(i)}</span>`);
      }
      codeEl.innerHTML = parts.join('\n');
    } else {
      const parts: string[] = [];
      for (let i = 0; i < lineCount; i++) parts.push(lineHtml(i));
      codeEl.innerHTML = parts.join('\n');
    }
    pre.appendChild(codeEl);
    el.replaceWith(pre);
  });
  root.querySelectorAll(EDITOR_ONLY_SELECTORS.join(',')).forEach((n) => n.remove());
  root.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'));
  root.querySelectorAll('[spellcheck]').forEach((n) => n.removeAttribute('spellcheck'));
  return root;
}

/** Removes classes/inline styles/data attributes so only semantic HTML remains (테마 스타일 없이 복사). */
export function stripPresentation(root: HTMLElement): HTMLElement {
  root.querySelectorAll('*').forEach((el) => {
    el.removeAttribute('class');
    el.removeAttribute('style');
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.startsWith('data-') || attr.name.startsWith('aria-')) el.removeAttribute(attr.name);
    }
  });
  return root;
}

/**
 * HTML tuned for pasting into MS Word: semantic markup plus inline styles Word understands
 * (fonts, table borders, code shading). Math/diagram SVGs stay as images Word can embed.
 */
export function buildWordHtml(fragment: HTMLElement): string {
  const root = stripPresentation(fragment.cloneNode(true) as HTMLElement);
  const style = (selector: string, css: string) =>
    root.querySelectorAll<HTMLElement>(selector).forEach((el) => el.setAttribute('style', css));
  style('table', 'border-collapse:collapse;border:1px solid #bfbfbf;');
  style('th', 'border:1px solid #bfbfbf;padding:4px 8px;background:#f2f2f2;font-weight:bold;text-align:left;');
  style('td', 'border:1px solid #bfbfbf;padding:4px 8px;');
  style(
    'pre',
    'background:#f6f8fa;border:1px solid #e1e4e8;padding:8px;font-family:Consolas,monospace;font-size:10pt;'
  );
  style('code', 'font-family:Consolas,monospace;background:#f6f8fa;');
  style('blockquote', 'margin:0 0 0 12pt;padding-left:8pt;border-left:3pt solid #d0d7de;color:#57606a;');
  return `<html><head><meta charset="utf-8"></head><body style="font-family:'Malgun Gothic','Segoe UI',sans-serif;font-size:11pt;">${root.innerHTML}</body></html>`;
}

// ---------------------------------------------------------------------------
// Links: headings, table of contents, footnotes, page breaks
// ---------------------------------------------------------------------------

const footnoteId = (label: string) => `fn-${slugify(label)}`;
const footnoteRefId = (label: string) => `fnref-${slugify(label)}`;

/**
 * Gives headings GitHub-style ids, turns `[toc]` into a list of links, links footnote references
 * and definitions both ways, and marks page breaks. Works on a cleaned clone.
 */
export function linkExportFragment(root: HTMLElement): HTMLElement {
  const slug = createSlugger();
  const headings = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'));
  const entries = headings.map((h) => {
    const text = (h.textContent ?? '').trim();
    const id = slug(text);
    h.id = id;
    return { level: Number(h.tagName.slice(1)), text, id };
  });

  root.querySelectorAll('.pm-toc-box, .pm-toc').forEach((toc) => {
    const nav = document.createElement('nav');
    nav.className = 'md-toc';
    const title = document.createElement('div');
    title.className = 'md-toc-title';
    title.textContent = t('toc.title');
    const list = document.createElement('ul');
    const min = entries.length ? Math.min(...entries.map((e) => e.level)) : 1;
    for (const e of entries) {
      const li = document.createElement('li');
      li.className = `md-toc-item md-toc-level-${e.level - min + 1}`;
      li.style.marginLeft = `${(e.level - min) * 1.25}em`;
      const a = document.createElement('a');
      a.href = `#${encodeURIComponent(e.id)}`;
      a.textContent = e.text || t('toc.untitled');
      li.appendChild(a);
      list.appendChild(li);
    }
    nav.append(title, list);
    toc.replaceWith(nav);
  });

  const seenRefs = new Set<string>();
  root.querySelectorAll<HTMLElement>('sup.pm-footnote-ref[data-footnote-ref]').forEach((sup) => {
    const label = sup.getAttribute('data-footnote-ref') ?? '';
    if (!seenRefs.has(label)) {
      sup.id = footnoteRefId(label);
      seenRefs.add(label);
    }
    const a = document.createElement('a');
    a.href = `#${footnoteId(label)}`;
    a.className = 'md-footnote-ref';
    a.textContent = sup.textContent ?? `[${label}]`;
    sup.replaceChildren(a);
  });
  root.querySelectorAll<HTMLElement>('.pm-footnote-def[data-footnote-def]').forEach((def) => {
    const label = def.getAttribute('data-footnote-def') ?? '';
    def.id = footnoteId(label);
    if (seenRefs.has(label)) {
      const back = document.createElement('a');
      back.href = `#${footnoteRefId(label)}`;
      back.className = 'md-footnote-back';
      back.textContent = ' ↩';
      def.appendChild(back);
    }
  });

  root.querySelectorAll<HTMLElement>('.pm-html-block[data-html]').forEach((block) => {
    if (isPageBreakHtml(block.getAttribute('data-html') ?? '')) {
      const br = document.createElement('div');
      br.className = 'md-page-break';
      block.replaceWith(br);
    }
  });
  root.querySelectorAll<HTMLElement>('p').forEach((p) => {
    if (/^\s*\\(newpage|pagebreak|clearpage)\s*$/.test(p.textContent ?? '') && p.children.length === 0) {
      const br = document.createElement('div');
      br.className = 'md-page-break';
      p.replaceWith(br);
    }
  });
  return root;
}

// ---------------------------------------------------------------------------
// Code blocks and diagrams from the Markdown source
// ---------------------------------------------------------------------------

/** Every code block of the document in order, highlighted (and diagrams rendered light). */
export async function codeBlocksFromMarkdown(markdown: string, lightDiagrams: boolean): Promise<ExportCodeBlock[]> {
  const doc = parseMarkdown(markdown);
  const nodes: { language: string; source: string; meta: string }[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'code_block') {
      nodes.push({
        language: String(node.attrs.language ?? ''),
        source: node.textContent,
        meta: String(node.attrs.meta ?? '')
      });
      return false;
    }
    return true;
  });
  const out: ExportCodeBlock[] = [];
  for (const n of nodes) {
    const block: ExportCodeBlock = {
      language: n.language,
      source: n.source,
      lines: await exportCodeLines(n.source, n.language, parseCodeMeta(n.meta).highlight)
    };
    if (lightDiagrams && areDiagramsRendered() && isDiagramLanguage(n.language)) {
      const res = await renderDiagramToSvg(n.language, n.source, 'default');
      if (!res.error && /<svg/i.test(res.svg)) block.diagramSvg = res.svg;
    }
    out.push(block);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Stylesheets and fonts
// ---------------------------------------------------------------------------

/** Rewrites `url(...)` in `css` to absolute URLs, resolved against the stylesheet's own URL. */
export function absolutizeCssUrls(css: string, base: string): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, quote: string, url: string) => {
    if (/^(data:|https?:|file:|blob:|#)/i.test(url)) return all;
    try {
      return `url(${quote}${new URL(url, base).href}${quote})`;
    } catch {
      return all;
    }
  });
}

/** Collects the app's same-origin CSS so exported HTML keeps the active theme's look. */
function collectDocumentCss(skipUserTheme: boolean): string {
  const chunks: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    if (skipUserTheme && (sheet.ownerNode as Element | null)?.id === 'user-theme-css') continue;
    const base = sheet.href ?? document.baseURI;
    try {
      for (const rule of Array.from(sheet.cssRules)) chunks.push(absolutizeCssUrls(rule.cssText, base));
    } catch {
      // Cross-origin stylesheet: skip
    }
  }
  return chunks.join('\n');
}

/** Whether a `unicode-range` list covers any of `codePoints` (no range = everything). */
export function unicodeRangeHits(range: string | null, codePoints: ReadonlySet<number>): boolean {
  if (!range) return true;
  for (const part of range.split(',')) {
    const m = /U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/i.exec(part.trim());
    if (!m) continue;
    const lo = parseInt(m[1].replace(/\?/g, '0'), 16);
    const hi = m[2] ? parseInt(m[2], 16) : parseInt(m[1].replace(/\?/g, 'f'), 16);
    for (const cp of codePoints) if (cp >= lo && cp <= hi) return true;
  }
  return false;
}

async function toDataUrl(url: string): Promise<string | null> {
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * Embeds the app's web fonts as data URIs, keeping only the faces whose `unicode-range` covers
 * characters of the document. Faces that cannot be read are dropped, so the page falls back to
 * system fonts instead of pointing at app files that do not exist elsewhere.
 */
async function embedFontFaces(css: string, text: string): Promise<string> {
  const codePoints = new Set<number>();
  for (const ch of text) codePoints.add(ch.codePointAt(0) ?? 0);
  const faces = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
  let out = css;
  for (const face of faces) {
    const range = /unicode-range:\s*([^;]+);?/i.exec(face)?.[1] ?? null;
    let replacement = '';
    if (unicodeRangeHits(range, codePoints)) {
      // Keep only the first source (woff2): every browser that reads it skips the fallbacks.
      let next = face.replace(/(src:\s*url\([^)]*\)(?:\s*format\([^)]*\))?)[^;}]*/i, '$1');
      const urls = [...next.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map((m) => m[1]);
      let ok = true;
      for (const url of urls) {
        if (url.startsWith('data:')) continue;
        const data = await toDataUrl(url);
        if (!data) {
          ok = false;
          break;
        }
        next = next.split(url).join(data);
      }
      replacement = ok ? next : '';
    }
    out = out.split(face).join(replacement);
  }
  return out;
}

/** Drops `@font-face` rules that point at app files (they do not exist next to an exported file). */
function dropAppFontFaces(css: string): string {
  return css.replace(/@font-face\s*\{[^}]*\}/g, (face) => (/url\(\s*['"]?(data:|https?:)/i.test(face) ? face : ''));
}

// ---------------------------------------------------------------------------
// Standalone documents
// ---------------------------------------------------------------------------

export interface StandaloneHtmlOptions {
  html?: HtmlExportOptions;
  /** Print layout for the PDF export. */
  pdf?: PdfExportOptions;
  /** Markdown of the document (code highlighting, light diagrams). */
  markdown?: string;
  /** Document style to lay the page out with; defaults to the one the editor shows. */
  docStyle?: DocStyle;
  /** Study style: handwriting font for titles; defaults to the editor's. */
  studyHandwriting?: boolean;
}

/**
 * Lifts the study-style cover page (`.pm-cover`, drawn inside the front matter box) out of the
 * front matter as `.md-cover`, so it prints while the YAML box stays hidden. Covers are dropped
 * when empty or when `keep` is false (the default style has no cover page).
 */
export function liftCoverPage(root: HTMLElement, keep = true): HTMLElement {
  root.querySelectorAll<HTMLElement>('.pm-cover').forEach((cover) => {
    const wrap = cover.closest('.pm-front-matter-wrap');
    if (!keep || cover.hidden || !cover.childElementCount) {
      cover.remove();
      return;
    }
    cover.className = 'md-cover';
    cover.removeAttribute('hidden');
    if (wrap) wrap.before(cover);
  });
  return root;
}

const LIGHT_THEME_ID = 'default';

function printCss(pdf: PdfExportOptions): string {
  return `
/* print layout (PDF export) */
html, body { background: ${pdf.printBackground ? 'var(--bg-color, #fff)' : '#fff'} !important; }
#write { max-width: none !important; margin: 0 !important; padding: 0 !important; }
#write .pm-front-matter-wrap, #write .pm-front-matter, #write pre[data-front-matter] { display: none !important; }
#write img, #write video, #write canvas, figure.md-diagram svg { max-width: 100% !important; height: auto !important; }
#write mjx-container[display="true"] { max-width: 100%; overflow-x: hidden; }
#write pre, #write pre code { white-space: pre-wrap !important; overflow-wrap: anywhere; word-break: break-word; overflow: visible !important; }
/* A wrapped numbered line continues after the number column, not under it */
#write pre.md-code-numbered .line { padding-left: 5ch; text-indent: -5ch; }
#write table { max-width: 100%; }
#write table td, #write table th { overflow-wrap: anywhere; }
#write thead { display: table-header-group; }
#write tr, #write img, #write figure, #write .pm-math-block, #write mjx-container[display="true"] { break-inside: avoid; page-break-inside: avoid; }
#write pre, #write .pm-callout, #write blockquote, #write .md-code-title { break-inside: avoid; page-break-inside: avoid; }
#write .md-code-title { break-after: avoid; page-break-after: avoid; }
#write h1, #write h2, #write h3, #write h4, #write h5, #write h6 { break-after: avoid; page-break-after: avoid; break-inside: avoid; }
#write p, #write li { orphans: 3; widows: 3; }
#write .md-page-break { break-before: page; page-break-before: always; height: 0; margin: 0; border: 0; }
#write a { text-decoration: none; }
${pdf.h1PageBreak ? '#write h1:not(:first-child) { break-before: page; page-break-before: always; }' : ''}
/* study style: a printed page's own type size (the screen size is for reading on screen), and a
   chapter title that opens a page starts at its top */
#write[data-doc-style='study'] { font-size: 10.5pt; }
#write[data-doc-style='study'] .md-page-break + h1, #write[data-doc-style='study'] > h1:first-child { margin-top: 0; }
#write[data-doc-style='study'] .md-cover { min-height: 60vh; }
`;
}

/**
 * Builds a standalone themed HTML document from the rendered editor surface: code keeps its
 * colours, headings get anchors, `[toc]` and footnotes link, fonts can be embedded. With `pdf`
 * the document carries the print layout the PDF export needs.
 */
export async function buildStandaloneHtml(
  writeEl: HTMLElement,
  title: string,
  options: StandaloneHtmlOptions = {}
): Promise<string> {
  const themeMode = options.pdf?.theme ?? options.html?.theme ?? 'current';
  const light = themeMode === 'light';
  const codeBlocks = options.markdown !== undefined ? await codeBlocksFromMarkdown(options.markdown, light) : undefined;
  const docStyle = options.docStyle ?? parseDocStyle(writeEl.getAttribute('data-doc-style')) ?? 'default';
  const lifted = liftCoverPage(writeEl.cloneNode(true) as HTMLElement, docStyle === 'study');
  const clone = linkExportFragment(cleanExportFragment(lifted, { codeBlocks }));
  clone.removeAttribute('style');
  const handOff =
    options.studyHandwriting !== undefined
      ? !options.studyHandwriting
      : writeEl.getAttribute('data-study-hand') === 'off';
  const writeAttrs =
    docStyle === 'default' ? '' : ` data-doc-style="${docStyle}"${handOff ? ' data-study-hand="off"' : ''}`;
  clone.classList.remove('is-focus-mode', 'is-typewriter-mode', 'is-readonly-mode');
  const theme = light ? LIGHT_THEME_ID : (document.documentElement.getAttribute('data-theme') ?? 'default');
  const userTheme = light ? null : document.documentElement.getAttribute('data-user-theme');
  const safeTitle = escapeHtml(title.replace(/\.[^.]+$/, ''));
  const fontSize = writeEl.style.fontSize ? `#write { font-size: ${writeEl.style.fontSize}; }` : '';
  let css = collectDocumentCss(light);
  if (options.pdf) {
    // The PDF is rendered from a temporary file in this app: absolute app URLs load fine.
  } else if (options.html?.embedFonts) {
    css = await embedFontFaces(css, clone.textContent ?? '');
  } else {
    css = dropAppFontFaces(css);
  }
  return `<!doctype html>
<html lang="${getLocale()}" data-theme="${theme}"${userTheme ? ` data-user-theme="${escapeHtml(userTheme)}"` : ''}>
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="generator" content="markdown-editor" />
<title>${safeTitle}</title>
<style>
${css}
/* export overrides */
html, body { height: auto !important; overflow: visible !important; }
body { margin: 0; background: var(--bg-color, #fff); }
#write { max-width: 860px; margin: 0 auto; padding: 32px 28px 64px; outline: none; }
#write .pm-md-focus { outline: none !important; box-shadow: none !important; }
figure.md-diagram { margin: 1em 0; text-align: center; }
figure.md-diagram svg { max-width: 100%; height: auto; }
nav.md-toc { margin: 1em 0; padding: 0.75em 1em; border: 1px solid var(--border-color, #ddd); border-radius: 4px; }
nav.md-toc .md-toc-title { font-weight: bold; margin-bottom: 0.4em; }
nav.md-toc ul { list-style: none; margin: 0; padding: 0; }
nav.md-toc li { margin: 0.15em 0; }
a.md-footnote-ref, a.md-footnote-back { text-decoration: none; }
#write[data-doc-style] .pm-front-matter-wrap { display: none; }
${fontSize}
${options.pdf ? printCss(options.pdf) : ''}
</style>
</head>
<body>
<div id="write" class="write"${writeAttrs}>
${clone.innerHTML}
</div>
</body>
</html>`;
}
