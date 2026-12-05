/**
 * @fileoverview Maps a fenced code block's info string (```lang) to a CodeMirror language.
 *
 * `LanguageDescription.matchLanguageName(..., fuzzy = true)` accepts an alias found anywhere
 * inside the name, so `text` / `plaintext` matched LaTeX (alias `tex`) and plain text blocks
 * were highlighted as TeX. Plain-text names are therefore resolved to "no language", exact
 * names/aliases win, then file extensions (`py`), and a fuzzy hit is only accepted when the
 * alias is a whole word.
 */

import { LanguageDescription } from '@codemirror/language';

/** Info strings that explicitly mean "no syntax highlighting". */
const PLAIN_TEXT_NAMES = new Set([
  'text',
  'plaintext',
  'plain',
  'txt',
  'none',
  'nohighlight',
  'no-highlight',
  'raw',
  'output'
]);

export function isPlainTextLanguage(lang: string): boolean {
  return PLAIN_TEXT_NAMES.has(lang.trim().toLowerCase());
}

export function resolveCodeLanguage(descs: readonly LanguageDescription[], lang: string): LanguageDescription | null {
  const name = lang.trim();
  if (!name || isPlainTextLanguage(name)) return null;

  const exact = LanguageDescription.matchLanguageName(descs, name, false);
  if (exact) return exact;

  // Info strings written as a file extension (```py, ```rs) that are not aliases.
  if (/^[\w+-]+$/.test(name)) {
    const byExt = LanguageDescription.matchFilename(descs, `file.${name.toLowerCase()}`);
    if (byExt) return byExt;
  }

  const fuzzy = LanguageDescription.matchLanguageName(descs, name, true);
  if (!fuzzy) return null;
  const words = name
    .toLowerCase()
    .split(/[^a-z0-9#+]+/)
    .filter(Boolean);
  const candidates = [fuzzy.name, ...fuzzy.alias].map((a) => a.toLowerCase());
  return candidates.some((c) => words.includes(c)) ? fuzzy : null;
}
