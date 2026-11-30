import { describe, expect, it } from 'vitest';
import {
  joinInfoString,
  parseCodeMeta,
  shouldShowLineNumbers,
  splitInfoString
} from '../src/renderer/editor/codeBlockMeta';
import { parseMarkdown } from '../src/renderer/editor/markdown/parser';
import { serializeMarkdown } from '../src/renderer/editor/markdown/serializer';
import { mergeAppSettings } from '../src/shared/settings';

const lines = (meta: string) => [...parseCodeMeta(meta).highlight].sort((a, b) => a - b);

describe('code block meta options', () => {
  it('parses highlight ranges', () => {
    expect(lines('{4}')).toEqual([4]);
    expect(lines('{1,3}')).toEqual([1, 3]);
    expect(lines('{2-4}')).toEqual([2, 3, 4]);
    expect(lines('{1, 3-5, 8}')).toEqual([1, 3, 4, 5, 8]);
    expect(lines('{5-2}')).toEqual([2, 3, 4, 5]);
    expect(lines('{1}{4}')).toEqual([1, 4]);
    expect(lines('{a,2,,0}')).toEqual([2]);
    expect(lines('')).toEqual([]);
  });

  it('caps huge ranges', () => {
    expect(parseCodeMeta('{1-999999999}').highlight.size).toBe(100000);
  });

  it('reads line-number switches and start values', () => {
    expect(parseCodeMeta('').lineNumbers).toBeNull();
    expect(parseCodeMeta('showLineNumbers')).toMatchObject({ lineNumbers: true, start: 1 });
    expect(parseCodeMeta('showLineNumbers=10')).toMatchObject({ lineNumbers: true, start: 10 });
    expect(parseCodeMeta('linenums')).toMatchObject({ lineNumbers: true });
    expect(parseCodeMeta('start=42')).toMatchObject({ lineNumbers: true, start: 42 });
    expect(parseCodeMeta('start="7"')).toMatchObject({ lineNumbers: true, start: 7 });
    expect(parseCodeMeta('start=abc')).toMatchObject({ lineNumbers: null, start: 1 });
    expect(parseCodeMeta('noLineNumbers').lineNumbers).toBe(false);
    expect(parseCodeMeta('NOLINENUMS').lineNumbers).toBe(false);
  });

  it('ignores unknown tokens but still reads the rest', () => {
    const o = parseCodeMeta('filename=fib.py {2} showLineNumbers=3');
    expect([...o.highlight]).toEqual([2]);
    expect(o).toMatchObject({ lineNumbers: true, start: 3, title: null });
  });

  it('reads the title, quoted or bare', () => {
    expect(parseCodeMeta('').title).toBeNull();
    expect(parseCodeMeta('title="fib.py"').title).toBe('fib.py');
    expect(parseCodeMeta("title='a b.py'").title).toBe('a b.py');
    expect(parseCodeMeta('title=main.rs').title).toBe('main.rs');
    expect(parseCodeMeta('TITLE="x"').title).toBe('x');
    expect(parseCodeMeta('title=""').title).toBe('');
    expect(parseCodeMeta('title="one" title="two"').title).toBe('one');
    expect(parseCodeMeta('subtitle="x"').title).toBeNull();
  });

  it('does not read options from inside a quoted title', () => {
    const o = parseCodeMeta('{2} title="my {5} noLineNumbers.py" showLineNumbers');
    expect(o.title).toBe('my {5} noLineNumbers.py');
    expect([...o.highlight]).toEqual([2]);
    expect(o.lineNumbers).toBe(true);
  });

  it('decides line numbers per mode, with block options winning', () => {
    const none = parseCodeMeta('');
    const on = parseCodeMeta('showLineNumbers');
    const off = parseCodeMeta('noLineNumbers');
    const ctx = (mode: 'off' | 'code' | 'all', recognizedLanguage: boolean, isDiagram = false) => ({
      mode,
      recognizedLanguage,
      isDiagram
    });

    expect(shouldShowLineNumbers(ctx('code', true), none)).toBe(true);
    expect(shouldShowLineNumbers(ctx('code', false), none)).toBe(false);
    expect(shouldShowLineNumbers(ctx('all', false), none)).toBe(true);
    expect(shouldShowLineNumbers(ctx('off', true), none)).toBe(false);
    expect(shouldShowLineNumbers(ctx('all', true, true), none)).toBe(false);

    expect(shouldShowLineNumbers(ctx('off', false), on)).toBe(true);
    expect(shouldShowLineNumbers(ctx('code', true, true), on)).toBe(true);
    expect(shouldShowLineNumbers(ctx('all', true), off)).toBe(false);
  });

  it('splits and joins the language box text', () => {
    expect(splitInfoString('  python  {2,4} linenums ')).toEqual({ language: 'python', meta: '{2,4} linenums' });
    expect(splitInfoString('js')).toEqual({ language: 'js', meta: '' });
    expect(splitInfoString('')).toEqual({ language: '', meta: '' });
    expect(joinInfoString('python', '{2}')).toBe('python {2}');
    expect(joinInfoString('python', '')).toBe('python');
    expect(joinInfoString('', '')).toBe('');
  });
});

describe('fence info string round-trip', () => {
  it('keeps options after the language', () => {
    const md = '```python {1,3} showLineNumbers=5 title="a.py"\nprint(1)\n```\n';
    const doc = parseMarkdown(md);
    const block = doc.child(0);
    expect(block.type.name).toBe('code_block');
    expect(block.attrs.language).toBe('python');
    expect(block.attrs.meta).toBe('{1,3} showLineNumbers=5 title="a.py"');
    expect(serializeMarkdown(doc)).toContain('```python {1,3} showLineNumbers=5 title="a.py"\nprint(1)\n```');
  });

  it('keeps a title with spaces', () => {
    const doc = parseMarkdown('```python title="my app.py"\nprint(1)\n```\n');
    expect(doc.child(0).attrs.meta).toBe('title="my app.py"');
    expect(parseCodeMeta(String(doc.child(0).attrs.meta)).title).toBe('my app.py');
    expect(serializeMarkdown(doc)).toContain('```python title="my app.py"\n');
  });

  it('leaves fences without options unchanged', () => {
    const md = '```js\nconst a = 1;\n```\n';
    const doc = parseMarkdown(md);
    expect(doc.child(0).attrs.meta).toBe('');
    expect(serializeMarkdown(doc)).toContain('```js\nconst a = 1;\n```');
  });

  it('keeps options on tilde fences', () => {
    const doc = parseMarkdown('~~~ts {2}\na\nb\n~~~\n');
    expect(doc.child(0).attrs).toMatchObject({ language: 'ts', meta: '{2}' });
  });
});

describe('codeLineNumbers setting', () => {
  it('defaults to code and rejects unknown values', () => {
    expect(mergeAppSettings(null).codeLineNumbers).toBe('code');
    expect(mergeAppSettings({ codeLineNumbers: 'all' }).codeLineNumbers).toBe('all');
    expect(mergeAppSettings({ codeLineNumbers: 'off' }).codeLineNumbers).toBe('off');
    expect(
      mergeAppSettings({ codeLineNumbers: 'bogus' as unknown as 'off' }).codeLineNumbers
    ).toBe('code');
  });
});

describe('fence opening lines', () => {
  it('does not open a fence when the backtick info string contains a backtick', () => {
    const doc = parseMarkdown('- ```` ```lang ```` then Space\n- next\n\n```python title="a.py"\nx\n```\n');
    const types: string[] = [];
    doc.forEach((n) => types.push(n.type.name));
    expect(types).toEqual(['bullet_list', 'code_block']);
    expect(doc.child(0).childCount).toBe(2);
    expect(doc.child(1).attrs).toMatchObject({ language: 'python', meta: 'title="a.py"' });
  });

  it('still allows backticks in a tilde fence info string', () => {
    const doc = parseMarkdown('~~~js `x`\na\n~~~\n');
    expect(doc.child(0).type.name).toBe('code_block');
    expect(doc.child(0).attrs.language).toBe('js');
  });
});
