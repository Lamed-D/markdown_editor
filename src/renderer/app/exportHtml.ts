/**
 * @fileoverview Turns the rendered editor surface into standalone / clipboard HTML (export, copy
 * as HTML, copy to Word, copy without theme).
 */
import { getLocale } from '../../shared/i18n';
import { parseCodeMeta } from '../editor/codeBlockMeta';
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
  'input.pm-fences-lang-input'
];

/** Strips editing chrome and replaces live CodeMirror hosts with static <pre><code>. */
export function cleanExportFragment(root: HTMLElement): HTMLElement {
  root.querySelectorAll('.pm-fences').forEach((fence) => {
    const el = fence as HTMLElement;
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
    if (preview && preview.innerHTML.trim() && el.classList.contains('pm-diagram-block')) {
      const fig = document.createElement('figure');
      fig.className = 'md-diagram';
      fig.innerHTML = preview.innerHTML;
      el.replaceWith(fig);
      return;
    }
    const lines = Array.from(el.querySelectorAll('.cm-line'));
    const numbered = el.classList.contains('pm-fences-numbered');
    const highlighted = lines.some((line) => line.classList.contains('cm-hl-line'));
    const pre = document.createElement('pre');
    const codeEl = document.createElement('code');
    if (lang) codeEl.className = `language-${lang}`;
    if (numbered || highlighted) {
      // One span per line so numbers (CSS counter, never part of the copied text) and
      // `{2,4-6}` highlights survive export. Plain `<pre><code>` otherwise, as before.
      pre.className = numbered ? 'md-code md-code-numbered' : 'md-code';
      if (numbered) {
        const start = parseCodeMeta(el.getAttribute('data-meta')).start;
        if (start !== 1) pre.style.setProperty('counter-reset', `md-line ${start - 1}`);
      }
      lines.forEach((line, i) => {
        if (i > 0) codeEl.appendChild(document.createTextNode('\n'));
        const span = document.createElement('span');
        span.className = line.classList.contains('cm-hl-line') ? 'line highlighted' : 'line';
        span.textContent = line.textContent ?? '';
        codeEl.appendChild(span);
      });
    } else {
      codeEl.textContent = lines.map((line) => line.textContent ?? '').join('\n');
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

/** Collects the app's same-origin CSS so exported HTML keeps the active theme's look. */
function collectDocumentCss(): string {
  const chunks: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) chunks.push(rule.cssText);
    } catch {
      // Cross-origin stylesheet: skip
    }
  }
  return chunks.join('\n');
}

/** Builds a standalone themed HTML document from the rendered editor surface . */
export function buildExportHtml(writeEl: HTMLElement, title: string): string {
  const clone = cleanExportFragment(writeEl.cloneNode(true) as HTMLElement);
  clone.removeAttribute('style');
  clone.classList.remove('is-focus-mode', 'is-typewriter-mode', 'is-readonly-mode');
  const theme = document.documentElement.getAttribute('data-theme') ?? 'default';
  const userTheme = document.documentElement.getAttribute('data-user-theme');
  const safeTitle = escapeHtml(title.replace(/\.[^.]+$/, ''));
  const fontSize = writeEl.style.fontSize ? `#write { font-size: ${writeEl.style.fontSize}; }` : '';
  return `<!doctype html>
<html lang="${getLocale()}" data-theme="${theme}"${userTheme ? ` data-user-theme="${escapeHtml(userTheme)}"` : ''}>
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="generator" content="markdown-editor" />
<title>${safeTitle}</title>
<style>
${collectDocumentCss()}
/* export overrides */
html, body { height: auto !important; overflow: visible !important; }
body { margin: 0; background: var(--bg-color, #fff); }
#write { max-width: 860px; margin: 0 auto; padding: 32px 28px 64px; outline: none; }
#write .pm-md-focus { outline: none !important; box-shadow: none !important; }
figure.md-diagram { margin: 1em 0; text-align: center; }
figure.md-diagram svg { max-width: 100%; height: auto; }
${fontSize}
</style>
</head>
<body>
<div id="write" class="write">
${clone.innerHTML}
</div>
</body>
</html>`;
}
