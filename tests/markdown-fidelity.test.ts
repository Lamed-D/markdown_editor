/**
 * @fileoverview Saving must not change what a document means: literal text stays literal,
 * list spacing is kept, and serializing twice gives the same text.
 */

import { describe, expect, it } from 'vitest';
import type { DocNode } from '../src/core/editor';
import { parseMarkdown } from '../src/renderer/editor/markdown/parser';
import { serializeMarkdown } from '../src/renderer/editor/markdown/serializer';
import { serializeMarkdownWithMap } from '../src/renderer/editor/markdown/sourceMap';

/** Node type names, mark names and text of the whole tree: equal shapes mean equal documents. */
function shape(doc: DocNode): string {
  const parts: string[] = [];
  doc.descendants((node) => {
    const marks = node.marks.map((m) => m.type.name).join('+');
    parts.push(node.isText ? `"${node.text}"${marks ? `<${marks}>` : ''}` : node.type.name);
    return true;
  });
  return parts.join(' ');
}

function roundTrip(md: string): { out: string; doc: DocNode; again: DocNode } {
  const doc = parseMarkdown(md);
  const out = serializeMarkdown(doc);
  return { out, doc, again: parseMarkdown(out) };
}

describe('escaped text stays literal after saving', () => {
  it.each([
    ['underscores', String.raw`a \_x\_ b`, 'a _x_ b'],
    ['double underscores', String.raw`\_\_x\_\_`, '__x__'],
    ['dollar signs', String.raw`a \$y\$ b`, 'a $y$ b'],
    ['highlight markers', String.raw`a \==z\== b`, 'a ==z== b'],
    ['superscript markers', String.raw`2\^3\^`, '2^3^'],
    ['HTML tags', String.raw`\<b>not bold\</b>`, '<b>not bold</b>'],
    ['angle-bracket URL', String.raw`\<https://example.com>`, '<https://example.com>'],
    ['stars', String.raw`\*literal\*`, '*literal*'],
    ['tildes', String.raw`\~~not del~~`, '~~not del~~'],
    ['brackets', String.raw`\[x\](y)`, '[x](y)'],
    ['backticks', 'a \\`code\\` b', 'a `code` b']
  ])('%s', (_name, md, text) => {
    const { doc, again, out } = roundTrip(md);
    expect(doc.textContent).toBe(text);
    expect(shape(again)).toBe(shape(doc));
    // Plain text: no marks or inline nodes were created on the way back
    expect(shape(again)).toBe(`paragraph "${text}"`);
    expect(serializeMarkdown(again)).toBe(out);
  });
});

describe('ordinary punctuation is not escaped', () => {
  it.each([
    'snake_case and a_b_c',
    'price $5 and $10',
    'a = b == c',
    'x^2 + y^2',
    'a < b and c > d',
    'List<String> items',
    'a | b',
    '50% of 3 * 4'.replace(' * ', ' x ')
  ])('%s', (md) => {
    expect(roundTrip(md).out).toBe(md);
  });
});

describe('list spacing', () => {
  it.each([
    ['tight bullets', '- a\n- b'],
    ['loose bullets', '- a\n\n- b'],
    ['loose ordered', '1. a\n\n2. b'],
    ['tight nested', '- a\n  - x\n  - y\n- b'],
    ['item with two paragraphs', '- a\n\n  para\n\n- b'],
    ['tight tasks', '- [ ] t1\n- [x] t2'],
    ['loose tasks', '- [ ] t1\n\n- [x] t2'],
    ['loose list between paragraphs', 'text\n\n- a\n\n- b\n\nafter'],
    ['loose list in a quote', '> - a\n>\n> - b']
  ])('keeps %s', (_name, md) => {
    expect(roundTrip(md).out).toBe(md);
  });

  it('writes the same text with and without the source map', () => {
    const doc = parseMarkdown('- a\n\n- b\n\n1. x\n2. y\n\n- [ ] t');
    expect(serializeMarkdownWithMap(doc).markdown).toBe(serializeMarkdown(doc));
  });

  it('gives task items in a list that mixes task and plain items a checkbox', () => {
    const { doc, again, out } = roundTrip('- a\n- [ ] mixed\n- [x] done');
    const list = doc.child(0);
    expect(list.type.name).toBe('bullet_list');
    expect([0, 1, 2].map((i) => list.child(i).attrs.checked)).toEqual([null, false, true]);
    expect(doc.textContent).toBe('amixeddone');
    expect(out).toBe('- a\n- [ ] mixed\n- [x] done');
    expect(serializeMarkdown(again)).toBe(out);
  });
});

describe('tables', () => {
  it('does not add a backslash to an escaped pipe in a code span on every save', () => {
    const md = '| a | b |\n| --- | --- |\n| `x \\| y` | 1 \\| 2 |\n';
    const first = serializeMarkdown(parseMarkdown(md));
    const second = serializeMarkdown(parseMarkdown(first));
    const third = serializeMarkdown(parseMarkdown(second));
    expect(first).toBe(md);
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(parseMarkdown(md).textContent).toContain('x | y');
  });
});

describe('link destinations', () => {
  it('wraps a destination with spaces in angle brackets', () => {
    const { out, doc, again } = roundTrip('[a](<./my file.md>) and ![b](<./my pic.png>)');
    expect(out).toBe('[a](<./my file.md>) and ![b](<./my pic.png>)');
    expect(shape(again)).toBe(shape(doc));
  });

  it('leaves ordinary and balanced-parenthesis destinations alone', () => {
    const md = '[a](./file.md) [c](https://x.com/a_(b)) ![d](./pic.png "t")';
    expect(roundTrip(md).out).toBe(md);
  });
});

describe('serializing is stable', () => {
  it.each([
    '# Title\n\nSome *em* and **strong** and `code` text.\n\n> quote\n\n---\n\n1. one\n2. two',
    'Setext\n===\n\n* star bullet\n+ plus bullet',
    '[ref][r] and ![img][i]\n\n[r]: https://example.com "T"\n[i]: ./a.png',
    'line1  \nline2\\\nline3',
    '$$\nx^2\n$$\n\ninline $a_b$ math and ==mark== ~sub~ ^sup^',
    '```js title="a.js"\nconst a = "_x_ $y$";\n```',
    '<div align="center">\n<b>html</b>\n</div>\n\ntext <kbd>Ctrl</kbd> <span style="color:red">red</span>'
  ])('%#', (md) => {
    const { out, doc, again } = roundTrip(md);
    expect(serializeMarkdown(again)).toBe(out);
    expect(shape(again)).toBe(shape(doc));
  });
});
