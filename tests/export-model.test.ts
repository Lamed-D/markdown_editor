import { describe, expect, it } from 'vitest';
import { buildExportDoc, isPageBreakHtml, mergeRuns } from '../src/renderer/app/exportModel';
import { fallbackColor, highlightCode } from '../src/renderer/app/codeTokens';
import {
  contentWidthMm,
  createSlugger,
  DEFAULT_EXPORT_OPTIONS,
  normalizeExportOptions,
  pageSizeMm,
  type ExportBlock
} from '../src/shared/exportModel';

const graphic = (alt: string) => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', width: 40, height: 20, alt });
const deps = {
  renderMath: async (tex: string) => graphic(tex),
  renderDiagram: async (_lang: string, code: string) => graphic(code)
};

function only<T extends ExportBlock['type']>(blocks: ExportBlock[], type: T): Extract<ExportBlock, { type: T }> {
  const found = blocks.find((b) => b.type === type);
  if (!found) throw new Error(`no ${type} block`);
  return found as Extract<ExportBlock, { type: T }>;
}

describe('export model', () => {
  it('maps headings with unique ids and builds the table of contents', async () => {
    const doc = await buildExportDoc('[toc]\n\n# Intro\n\n## 소개 문단\n\n# Intro\n', 'a.md', deps);
    const toc = only(doc.blocks, 'toc');
    expect(toc.entries.map((e) => e.id)).toEqual(['intro', '소개-문단', 'intro-1']);
    const headings = doc.blocks.filter((b) => b.type === 'heading');
    expect(headings.map((h) => (h as { id: string }).id)).toEqual(['intro', '소개-문단', 'intro-1']);
    expect(doc.title).toBe('a');
  });

  it('keeps inline formats, links and merges neighbouring runs', async () => {
    const doc = await buildExportDoc('**bold** *it* ~~del~~ ==mark== `code` [link](https://example.com)\n', 'x', deps);
    const p = only(doc.blocks, 'paragraph');
    const texts = p.content.filter((c) => c.type === 'text');
    expect(texts.find((r) => r.text === 'bold')).toMatchObject({ bold: true });
    expect(texts.find((r) => r.text === 'it')).toMatchObject({ italic: true });
    expect(texts.find((r) => r.text === 'del')).toMatchObject({ strike: true });
    expect(texts.find((r) => r.text === 'mark')).toMatchObject({ highlight: true });
    expect(texts.find((r) => r.text === 'code')).toMatchObject({ code: true });
    expect(texts.find((r) => r.text === 'link')).toMatchObject({ href: 'https://example.com' });
    expect(
      mergeRuns([
        { type: 'text', text: 'a' },
        { type: 'text', text: 'b' }
      ])
    ).toEqual([{ type: 'text', text: 'ab' }]);
  });

  it('keeps list nesting, numbering start and task states', async () => {
    const md = '3. one\n4. two\n   - nested\n\n- [x] done\n- [ ] todo\n';
    const doc = await buildExportDoc(md, 'x', deps);
    const lists = doc.blocks.filter((b) => b.type === 'list') as Extract<ExportBlock, { type: 'list' }>[];
    expect(lists[0]).toMatchObject({ ordered: true, start: 3 });
    expect(lists[0].items[1].blocks.some((b) => b.type === 'list')).toBe(true);
    expect(lists[1].items.map((i) => i.checked)).toEqual([true, false]);
  });

  it('keeps table headers and column alignment', async () => {
    const doc = await buildExportDoc('| a | b |\n|:--|--:|\n| 1 | 2 |\n', 'x', deps);
    const table = only(doc.blocks, 'table');
    expect(table.rows[0].every((c) => c.header)).toBe(true);
    expect(table.rows[1].map((c) => c.align)).toEqual(['left', 'right']);
  });

  it('collects footnotes in reference order', async () => {
    const doc = await buildExportDoc('A[^b] and B[^a].\n\n[^a]: first def\n[^b]: second def\n', 'x', deps);
    expect(doc.footnotes.map((f) => f.label)).toEqual(['b', 'a']);
    expect(doc.blocks.some((b) => b.type === 'paragraph' && JSON.stringify(b).includes('second def'))).toBe(false);
  });

  it('reads code options, math, diagrams, callouts, images and page breaks', async () => {
    const md = [
      '```js title="a.js" showLineNumbers {2}',
      'const a = 1;',
      'const b = "s";',
      '```',
      '',
      '$$x^2$$',
      '',
      '```mermaid',
      'graph TD; A-->B',
      '```',
      '',
      '> [!WARNING]',
      '> careful',
      '',
      '<img src="pic.png" width="300">',
      '',
      '\\newpage',
      '',
      'inline $a+b$ math'
    ].join('\n');
    const doc = await buildExportDoc(md, 'x', deps);
    const code = only(doc.blocks, 'code');
    expect(code).toMatchObject({ language: 'js', title: 'a.js', lineNumbers: true, start: 1 });
    expect(code.lines.map((l) => l.highlighted)).toEqual([false, true]);
    expect(code.lines[0].runs.map((r) => r.text).join('')).toBe('const a = 1;');
    expect(only(doc.blocks, 'math')).toMatchObject({ tex: 'x^2' });
    expect(only(doc.blocks, 'diagram')).toMatchObject({ language: 'mermaid' });
    expect(only(doc.blocks, 'callout')).toMatchObject({ kind: 'WARNING' });
    expect(doc.blocks.some((b) => b.type === 'pageBreak')).toBe(true);
    const inlineMath = doc.blocks.find((b) => b.type === 'paragraph' && b.content.some((c) => c.type === 'math'));
    expect(inlineMath).toBeTruthy();
  });

  it('reads front matter into document properties', async () => {
    const doc = await buildExportDoc('---\ntitle: 보고서\nauthor: Kim\n---\n\nbody\n', 'x', deps);
    expect(doc.meta).toMatchObject({ title: '보고서', author: 'Kim' });
  });

  it('recognises page-break HTML', () => {
    expect(isPageBreakHtml('<!-- pagebreak -->')).toBe(true);
    expect(isPageBreakHtml('<div style="page-break-before: always"></div>')).toBe(true);
    expect(isPageBreakHtml('<div>text</div>')).toBe(false);
  });
});

describe('code tokens', () => {
  it('colours tokens with the light palette', async () => {
    const lines = await highlightCode('const x = "s"; // c', 'javascript');
    const runs = lines[0];
    expect(runs.map((r) => r.text).join('')).toBe('const x = "s"; // c');
    expect(runs.find((r) => r.text === 'const')?.color).toBe('#770088');
    expect(runs.find((r) => r.text.includes('"s"'))?.color).toBe('#aa1111');
  });

  it('keeps plain text and empty lines', async () => {
    const lines = await highlightCode('a\n\nb', 'text');
    expect(lines.length).toBe(3);
    expect(lines[1]).toEqual([]);
    expect(fallbackColor('var(--cm-x, #abc)')).toBe('#aabbcc');
  });
});

describe('export options', () => {
  it('computes page sizes with orientation and margins', () => {
    const page = { ...DEFAULT_EXPORT_OPTIONS.docx.page, paper: 'A4' as const, orientation: 'landscape' as const };
    expect(pageSizeMm(page)).toEqual({ width: 297, height: 210 });
    expect(contentWidthMm({ ...page, orientation: 'portrait', margins: 'narrow' })).toBeCloseTo(184.6, 1);
    expect(pageSizeMm({ ...page, paper: 'B5', orientation: 'portrait' })).toEqual({ width: 182, height: 257 });
  });

  it('repairs invalid options', () => {
    const fixed = normalizeExportOptions({
      pdf: { page: { paper: 'Z9', customWidthMm: 5 }, scale: 999, headerFooter: 'x' },
      docx: { font: 'Bad"Font', fontSize: '12' }
    });
    expect(fixed.pdf.page.paper).toBe('A4');
    expect(fixed.pdf.page.customWidthMm).toBe(50);
    expect(fixed.pdf.scale).toBe(200);
    expect(fixed.pdf.headerFooter).toBe('pageNumber');
    expect(fixed.docx.font).toBe('Calibri');
    expect(fixed.docx.fontSize).toBe(12);
  });

  it('makes unique slugs', () => {
    const slug = createSlugger();
    expect([slug('A b'), slug('A b'), slug('a-b-1'), slug('!!')]).toEqual(['a-b', 'a-b-1', 'a-b-1-1', 'section']);
  });
});
