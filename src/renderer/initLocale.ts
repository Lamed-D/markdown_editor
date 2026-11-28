/**
 * @fileoverview Sets the UI language before any other renderer module runs.
 *
 * Imported FIRST by `App.ts` so module-level code elsewhere already sees the right locale.
 * The main process passes the resolved language as `?lang=ko|en`; in a plain browser
 * (no Electron) the stored settings and `navigator.languages` decide.
 */

import { isLocale, resolveLocale, setLocale, type Locale } from '../shared/i18n';
import type { LanguageSetting } from '../shared/settings';

function detectLocale(): Locale {
  try {
    const fromQuery = new URLSearchParams(window.location.search).get('lang');
    if (isLocale(fromQuery)) return fromQuery;
  } catch {
    // ignore
  }
  let setting: LanguageSetting = 'auto';
  try {
    const raw = localStorage.getItem('md_editor_settings_v1');
    const parsed = raw ? (JSON.parse(raw) as { language?: unknown }) : null;
    if (parsed?.language === 'ko' || parsed?.language === 'en') setting = parsed.language;
  } catch {
    // ignore
  }
  const langs = typeof navigator !== 'undefined' ? [...(navigator.languages ?? []), navigator.language] : [];
  return resolveLocale(setting, langs);
}

const locale = detectLocale();
setLocale(locale);
if (typeof document !== 'undefined') document.documentElement.lang = locale;

export {};
