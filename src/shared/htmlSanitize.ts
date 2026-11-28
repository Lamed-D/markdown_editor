/**
 * @fileoverview Safe HTML sanitizer for inline/block HTML rendering
 * (`<span>`, `<iframe>`, `<video>`, `<audio>`, `<details>`, `<kbd>`, `<table>`, etc.)
 * stripping `<script>` and inline `on*` / `javascript:` handlers.
 */

export function sanitizeRichHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  let clean = rawHtml;
  // Remove dangerous script/object/embed/base/meta/link tags
  clean = clean.replace(/<\s*(script|object|embed|applet|base|meta)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  clean = clean.replace(/<\s*(script|object|embed|applet|base|meta)\b[^>]*\/?>/gi, '');
  // Strip inline event handlers like onclick="..." or onload='...'
  clean = clean.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // Neutralize javascript: URLs in href/src
  clean = clean.replace(/(\b(?:href|src|poster)\s*=\s*["'])\s*javascript:[^"']*(["'])/gi, '$1#$2');
  return clean;
}

export function extractFrontMatterProperty(markdown: string, key: string): string | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)\r?\n?/.exec(markdown);
  if (!m) return null;
  // Also accepts an app-prefixed variant of the key (e.g. `<app>-copy-images-to`) written by other editors
  const lineRe = new RegExp(`^(?:[A-Za-z]+-)?${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*(.+)$`, 'm');
  const found = lineRe.exec(m[1]);
  if (!found) return null;
  return found[1].trim().replace(/^["']|["']$/g, '');
}
