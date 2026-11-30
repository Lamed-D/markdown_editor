/**
 * @fileoverview Code block display options read from the fence info string.
 *
 * The first word of the info string is the language; the rest (`meta`) may carry options in
 * the common GitHub / Docusaurus / rehype-pretty-code style:
 *
 *   ```python {2,4-6} showLineNumbers=10 title="fib.py"
 *
 * - `{2,4-6}`                          highlight lines 2 and 4–6
 * - `showLineNumbers` / `linenums`     force line numbers on for this block
 * - `showLineNumbers=10` / `start=10`  number lines starting at 10 (also turns numbers on)
 * - `noLineNumbers` / `nolinenums`     force line numbers off for this block
 * - `title="fib.py"` / `title=fib.py`  caption shown above the block (quotes allow spaces)
 *
 * Unknown tokens are ignored here and kept verbatim in the document.
 */

import type { CodeLineNumberMode } from '../../shared/settings';

export type { CodeLineNumberMode };

export interface CodeMetaOptions {
  /** 1-based line numbers (as written, i.e. relative to the first line of the block) to highlight. */
  highlight: Set<number>;
  /** Per-block override: true = show, false = hide, null = follow the global setting. */
  lineNumbers: boolean | null;
  /** Number shown for the first line. */
  start: number;
  /** Caption shown above the block (`title="fib.py"`), or null when absent. */
  title: string | null;
}

/** Upper bound on a highlight range so `{1-99999999}` cannot allocate a huge set. */
const MAX_HIGHLIGHT_LINE = 100000;

function parseHighlightRanges(body: string, out: Set<number>): void {
  for (const part of body.split(',')) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!m) continue;
    let a = Number(m[1]);
    let b = m[2] !== undefined ? Number(m[2]) : a;
    if (a > b) [a, b] = [b, a];
    a = Math.max(1, a);
    b = Math.min(b, MAX_HIGHLIGHT_LINE);
    for (let n = a; n <= b; n++) out.add(n);
  }
}

function parseStart(value: string | undefined): number | null {
  if (value === undefined) return null;
  const v = value.replace(/^["']|["']$/g, '');
  if (!/^\d+$/.test(v)) return null;
  return Number(v);
}

export function parseCodeMeta(meta: string | null | undefined): CodeMetaOptions {
  const options: CodeMetaOptions = { highlight: new Set(), lineNumbers: null, start: 1, title: null };
  if (!meta) return options;

  // A quoted title may contain spaces and braces (`title="my {app}.py"`), so take it out first.
  // The first title wins, like other Markdown tools.
  const withoutTitle = meta.replace(
    /(^|\s)title=(?:"([^"]*)"|'([^']*)'|(\S*))/gi,
    (_all, lead: string, dq?: string, sq?: string, bare?: string) => {
      if (options.title === null) options.title = (dq ?? sq ?? bare ?? '').trim();
      return lead + ' ';
    }
  );

  // Highlight blocks may contain spaces (`{1, 3-4}`), so pull them out before tokenizing.
  const rest = withoutTitle.replace(/\{([^{}]*)\}/g, (_all, body: string) => {
    parseHighlightRanges(body, options.highlight);
    return ' ';
  });

  for (const token of rest.split(/\s+/)) {
    if (!token) continue;
    const eq = token.indexOf('=');
    const key = (eq < 0 ? token : token.slice(0, eq)).toLowerCase();
    const value = eq < 0 ? undefined : token.slice(eq + 1);
    if (key === 'showlinenumbers' || key === 'linenums' || key === 'linenumbers') {
      options.lineNumbers = true;
      const start = parseStart(value);
      if (start !== null) options.start = start;
    } else if (key === 'start' || key === 'startline') {
      const start = parseStart(value);
      if (start !== null) {
        options.start = start;
        options.lineNumbers = true;
      }
    } else if (key === 'nolinenumbers' || key === 'nolinenums') {
      options.lineNumbers = false;
    }
  }
  return options;
}

export interface LineNumberContext {
  mode: CodeLineNumberMode;
  /** The language resolved to a known CodeMirror language (python, ts, …). */
  recognizedLanguage: boolean;
  /** The block renders as a diagram (mermaid, sequence, flow). */
  isDiagram: boolean;
}

/** Whether a code block shows the line-number gutter. A per-block option wins over the mode. */
export function shouldShowLineNumbers(ctx: LineNumberContext, options: CodeMetaOptions): boolean {
  if (options.lineNumbers !== null) return options.lineNumbers;
  if (ctx.isDiagram) return false;
  if (ctx.mode === 'all') return true;
  if (ctx.mode === 'code') return ctx.recognizedLanguage;
  return false;
}

/** Splits a full info string typed in the language box into `language` + `meta`. */
export function splitInfoString(info: string): { language: string; meta: string } {
  const trimmed = info.trim();
  const language = trimmed.split(/\s+/)[0] ?? '';
  return { language, meta: trimmed.slice(language.length).trim() };
}

/** Joins `language` + `meta` back into the info string shown in the language box. */
export function joinInfoString(language: string, meta: string): string {
  return [language.trim(), meta.trim()].filter(Boolean).join(' ');
}
