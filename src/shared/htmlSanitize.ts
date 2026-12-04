/**
 * @fileoverview Safe HTML sanitizer for inline/block HTML rendering
 * (`<span>`, `<iframe>`, `<video>`, `<audio>`, `<details>`, `<kbd>`, `<table>`, etc.).
 *
 * Document HTML is untrusted: opening a Markdown file must never run script in the app
 * window, where `window.editorAPI` can write files. Sanitizing is done on a parsed DOM
 * (DOMPurify), not with regular expressions, so malformed markup cannot slip through.
 */

import createDOMPurify, { type DOMPurify } from 'dompurify';

/** What an embedded frame may do. No top navigation, no escaping popups, no downloads. */
const IFRAME_SANDBOX = 'allow-scripts allow-same-origin allow-presentation allow-popups allow-forms';

/**
 * URL attribute values that may stay: web links, mail/phone links, local files (resolved to
 * `mdlocal:` by the node views), Windows drive paths, and anything relative. Script-bearing
 * schemes (`javascript:`, `vbscript:`, `data:` outside images/media) are dropped.
 */
const ALLOWED_URI = /^(?:(?:https?|mailto|tel|file|mdlocal):|[a-z]:[\\/]|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

let purifier: DOMPurify | null = null;

function isForeignWebUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    // A frame pointing back at the app's own origin (dev server) would share its privileges
    return url.origin !== globalThis.location?.origin;
  } catch {
    return false;
  }
}

function getPurifier(): DOMPurify {
  if (purifier) return purifier;
  const instance = createDOMPurify(globalThis.window);
  instance.addHook('afterSanitizeAttributes', (node) => {
    if (node.nodeName === 'IFRAME') {
      // A frame without a web address would be an empty same-origin document: drop it
      if (!isForeignWebUrl(node.getAttribute('src') ?? '')) {
        node.remove();
        return;
      }
      node.setAttribute('sandbox', IFRAME_SANDBOX);
      node.setAttribute('referrerpolicy', 'no-referrer');
    }
    if (node.nodeName === 'A' && node.hasAttribute('href')) {
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
  purifier = instance;
  return instance;
}

export function sanitizeRichHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  return getPurifier().sanitize(rawHtml, {
    ADD_TAGS: ['iframe'],
    ADD_ATTR: ['allow', 'allowfullscreen', 'frameborder', 'scrolling', 'target'],
    FORBID_TAGS: ['style', 'link', 'form', 'base', 'meta', 'object', 'embed', 'applet'],
    FORBID_ATTR: ['srcdoc', 'action', 'formaction', 'ping'],
    ALLOWED_URI_REGEXP: ALLOWED_URI,
    ALLOW_UNKNOWN_PROTOCOLS: false
  });
}

/**
 * Link target as it may appear in a live `href`: web/mail/phone links, local files, `#anchors`
 * and relative paths. Anything else (`javascript:`, `data:`, `vbscript:`...) yields `null`,
 * so the link still shows but cannot run or load anything when clicked.
 */
export function safeLinkHref(href: unknown): string | null {
  const raw = typeof href === 'string' ? href : '';
  if (!raw) return null;
  // Browsers ignore control characters and whitespace inside the scheme
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw.replace(/[\u0000-\u0020]/g, ''))?.[1]?.toLowerCase();
  if (!scheme) return raw;
  if (scheme.length === 1) return raw; // Windows drive letter, e.g. C:/notes/a.md
  return ['http', 'https', 'mailto', 'tel', 'file'].includes(scheme) ? raw : null;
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
