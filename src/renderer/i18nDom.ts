/**
 * @fileoverview Fills static markup (index.html) with translated text.
 *
 * Elements opt in with attributes naming a message key:
 * - `data-i18n`             → textContent
 * - `data-i18n-html`        → innerHTML (only for trusted dictionary strings with inline markup)
 * - `data-i18n-title`       → `title` attribute (the tooltip system later turns it into `data-tip`)
 * - `data-i18n-placeholder` → `placeholder` attribute
 * - `data-i18n-aria-label`  → `aria-label` attribute
 *
 * Unknown keys are left untouched so the Korean fallback text in the HTML stays visible.
 */

import { hasMessage, t } from '../shared/i18n';

const ATTRIBUTE_TARGETS: Array<[dataAttr: string, targetAttr: string]> = [
  ['data-i18n-title', 'title'],
  ['data-i18n-placeholder', 'placeholder'],
  ['data-i18n-aria-label', 'aria-label']
];

function lookup(key: string | null): string | null {
  if (!key || !hasMessage(key)) return null;
  return t(key);
}

/** Applies translations to every annotated element under `root` (default: the whole document). */
export function applyDomI18n(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const text = lookup(el.getAttribute('data-i18n'));
    if (text !== null) el.textContent = text;
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-html]').forEach((el) => {
    const html = lookup(el.getAttribute('data-i18n-html'));
    if (html !== null) el.innerHTML = html;
  });
  for (const [dataAttr, targetAttr] of ATTRIBUTE_TARGETS) {
    root.querySelectorAll<HTMLElement>(`[${dataAttr}]`).forEach((el) => {
      const text = lookup(el.getAttribute(dataAttr));
      if (text !== null) el.setAttribute(targetAttr, text);
    });
  }
}
