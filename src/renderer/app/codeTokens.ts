/**
 * @fileoverview Syntax-highlights code for export without a live CodeMirror view: parses the code
 * with the block's CodeMirror language and colours the tokens with the light code palette
 * (`lightHighlight`), so exported documents keep the colours shown in the editor's light theme
 * whatever theme is on screen. Lines are returned whole, so long blocks that CodeMirror only
 * partly draws on screen export completely.
 */
import { languages } from '@codemirror/language-data';
import { highlightTree, tagHighlighter } from '@lezer/highlight';
import type { ExportCodeLine, ExportTextRun } from '../../shared/exportModel';
import { resolveCodeLanguage } from '../editor/codeLanguage';
import { lightHighlight } from '../editor/nodeviews/codeBlockView';

interface TokenStyle {
  color?: string;
  css?: string;
  bold?: boolean;
  italic?: boolean;
}

/** `var(--cm-keyword, #770088)` → `#770088`; plain colours are kept. */
export function fallbackColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim();
  const varMatch = /^var\([^,]+,\s*([^)]+)\)$/.exec(v);
  const color = (varMatch ? varMatch[1] : v).trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color);
  if (!hex) return undefined;
  const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
  return `#${h.toLowerCase()}`;
}

const STYLES: TokenStyle[] = lightHighlight.specs.map((spec) => ({
  color: fallbackColor(spec.color),
  css: typeof spec.color === 'string' ? spec.color : undefined,
  bold: spec.fontWeight === 'bold' || undefined,
  italic: spec.fontStyle === 'italic' || undefined
}));

const highlighter = tagHighlighter(lightHighlight.specs.map((spec, i) => ({ tag: spec.tag, class: `s${i}` })));

function styleOf(classes: string): TokenStyle | null {
  const first = /s(\d+)/.exec(classes);
  return first ? (STYLES[Number(first[1])] ?? null) : null;
}

/** Splits `code` into lines of runs, coloured when the language is known. */
export async function highlightCode(code: string, language: string): Promise<ExportTextRun[][]> {
  const text = code.replace(/\r\n?/g, '\n');
  const perChar: (TokenStyle | null)[] = new Array(text.length).fill(null);
  const desc = language ? resolveCodeLanguage(languages, language) : null;
  if (desc) {
    try {
      const support = await desc.load();
      const tree = support.language.parser.parse(text);
      highlightTree(tree, highlighter, (from, to, classes) => {
        const style = styleOf(classes);
        if (!style) return;
        for (let i = from; i < to && i < perChar.length; i++) perChar[i] = style;
      });
    } catch {
      // Unknown grammar or parse failure: plain text
    }
  }

  const lines: ExportTextRun[][] = [];
  let line: ExportTextRun[] = [];
  let buf = '';
  let cur: TokenStyle | null = null;
  const flush = () => {
    if (!buf) return;
    const run: ExportTextRun = { type: 'text', text: buf };
    if (cur?.color) run.color = cur.color;
    if (cur?.css) run.cssColor = cur.css;
    if (cur?.bold) run.bolder = true;
    if (cur?.italic) run.slanted = true;
    line.push(run);
    buf = '';
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\n') {
      flush();
      lines.push(line);
      line = [];
      cur = null;
      continue;
    }
    const style = perChar[i];
    if (style !== cur) {
      flush();
      cur = style;
    }
    buf += ch;
  }
  flush();
  lines.push(line);
  return lines;
}

/** Lines for an export code block, with `{2,4-6}` highlights applied. */
export async function exportCodeLines(
  code: string,
  language: string,
  highlighted: ReadonlySet<number>
): Promise<ExportCodeLine[]> {
  const lines = await highlightCode(code, language);
  return lines.map((runs, i) => ({ runs, highlighted: highlighted.has(i + 1) }));
}
