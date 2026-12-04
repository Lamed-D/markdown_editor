/**
 * @fileoverview Find matches must point at the matched text even when the paragraph holds
 * inline nodes that have no text of their own (images, inline math, line breaks, footnotes).
 */

import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../src/renderer/editor/markdown/parser';
import { findMatchesInDoc } from '../src/renderer/editor/plugins/searchPlugin';

const OPTS = { caseSensitive: false, wholeWord: false, regex: false };

function matchedTexts(md: string, query: string, extra: Partial<typeof OPTS> = {}): string[] {
  const doc = parseMarkdown(md);
  return findMatchesInDoc(doc, { ...OPTS, ...extra, query }).map((m) => doc.textBetween(m.from, m.to));
}

describe('findMatchesInDoc positions', () => {
  it('finds text after an image', () => {
    expect(matchedTexts('before ![pic](a.png) target and target', 'target')).toEqual(['target', 'target']);
  });

  it('finds text after inline math, a hard break and a footnote reference', () => {
    const md = 'x $a+b$ needle  \nneedle[^1] needle\n\n[^1]: note';
    expect(matchedTexts(md, 'needle')).toEqual(['needle', 'needle', 'needle']);
  });

  it('finds text after several inline nodes in a row', () => {
    expect(matchedTexts('![a](1.png)![b](2.png)![c](3.png)word', 'word')).toEqual(['word']);
  });

  it('still finds text in plain paragraphs, headings, lists and tables', () => {
    const md = '# key one\n\nkey two\n\n- key three\n\n| a |\n| --- |\n| key four |';
    expect(matchedTexts(md, 'key')).toEqual(['key', 'key', 'key', 'key']);
  });

  it('does not match across an inline node', () => {
    expect(matchedTexts('ab![x](1.png)cd', 'abcd')).toEqual([]);
    expect(matchedTexts('ab![x](1.png)cd', 'b.c', { regex: true })).toEqual([]);
  });

  it('honours whole-word and case options with shifted positions', () => {
    const md = '![x](1.png) Cat cat concat';
    expect(matchedTexts(md, 'cat', { wholeWord: true })).toEqual(['Cat', 'cat']);
    expect(matchedTexts(md, 'cat', { caseSensitive: true })).toEqual(['cat', 'cat']);
  });
});
