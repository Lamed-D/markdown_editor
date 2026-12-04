import { parseMarkdown } from '../src/renderer/editor/markdown/parser';
import { serializeMarkdown } from '../src/renderer/editor/markdown/serializer';
import {
  alignTextOffset,
  docPosToSourceOffset,
  parseMarkdownWithLines,
  serializeMarkdownWithMap,
  sourceOffsetToDocPos,
  sourceOffsetToParsedDocPos
} from '../src/renderer/editor/markdown/sourceMap';

const SAMPLE = [
  '---',
  'title: 예제',
  '---',
  '',
  '# 제목 **굵게**',
  '',
  '첫 문단에 [링크](https://example.com)와 `코드`가 있다.',
  '',
  '- 항목 하나',
  '- 항목 *둘*',
  '  - 중첩 항목',
  '',
  '> 인용문 첫 줄',
  '> 둘째 줄',
  '',
  '```python',
  'def f(x):',
  '    return x * 2',
  '```',
  '',
  '| a | b |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '[ref]: https://example.org',
  '',
  '마지막 문단 $x^2$ 끝'
].join('\n');

/** Every position inside text of a text block, with the character found there. */
function textPositions(doc: ReturnType<typeof parseMarkdown>): Array<{ pos: number; ch: string }> {
  const out: Array<{ pos: number; ch: string }> = [];
  doc.descendants((node, pos) => {
    if (node.isText) {
      const text = node.text ?? '';
      for (let i = 0; i < text.length; i++) out.push({ pos: pos + i, ch: text[i] });
    }
  });
  return out;
}

describe('source map (rendered ↔ Markdown positions)', () => {
  it('serializes exactly like serializeMarkdown', () => {
    const doc = parseMarkdown(SAMPLE);
    const map = serializeMarkdownWithMap(doc);
    expect(map.markdown).toBe(serializeMarkdown(doc));
    let blockCount = 0;
    doc.descendants((node) => {
      if (!node.isBlock) return false;
      blockCount++;
      return node.type.name !== 'table';
    });
    expect(map.blocks.length).toBe(blockCount);
  });

  it('maps every text character to the same character in the source', () => {
    const doc = parseMarkdown(SAMPLE);
    const map = serializeMarkdownWithMap(doc);
    const insideTable = (pos: number) => {
      const $pos = doc.resolve(pos);
      for (let d = $pos.depth; d > 0; d--) if ($pos.node(d).type.name === 'table') return true;
      return false;
    };
    for (const { pos, ch } of textPositions(doc)) {
      if (insideTable(pos)) continue;
      const off = docPosToSourceOffset(map, pos);
      expect(map.markdown[off], `pos ${pos} (${ch})`).toBe(ch);
    }
  });

  it('round-trips positions through an unedited source', () => {
    const doc = parseMarkdown(SAMPLE);
    const map = serializeMarkdownWithMap(doc);
    for (const { pos } of textPositions(doc)) {
      const $pos = doc.resolve(pos);
      if ($pos.parent.type.name === 'table_cell' || $pos.parent.type.name === 'table_header') continue;
      let inTable = false;
      for (let d = $pos.depth; d > 0; d--) if ($pos.node(d).type.name === 'table') inTable = true;
      if (inTable) continue;
      expect(sourceOffsetToDocPos(map, docPosToSourceOffset(map, pos))).toBe(pos);
    }
  });

  it('maps code block lines one to one', () => {
    const doc = parseMarkdown('para\n\n```js\nconst a = 1;\nconst b = 2;\n```\n');
    const map = serializeMarkdownWithMap(doc);
    const code = map.blocks.find((b) => b.node.type.name === 'code_block')!;
    const bPos = code.pos + 1 + 'const a = 1;\n'.length;
    const off = docPosToSourceOffset(map, bPos);
    expect(map.markdown.slice(off, off + 'const b'.length)).toBe('const b');
  });

  it('records top-level block start lines, skipping reference definitions that are used', () => {
    const md = 'a [r]\n\n[r]: https://x.y\n\n# h\n\n- x\n- y\n';
    const { doc, topLines } = parseMarkdownWithLines(md);
    expect(doc.childCount).toBe(3);
    expect(topLines).toEqual([0, 4, 6]);
  });

  it('maps an offset in an edited source to the parsed document', () => {
    const md = '# 제목\n\n추가한 문단\n\n본문 **굵게** 끝\n';
    const { doc, topLines } = parseMarkdownWithLines(md);
    const off = md.indexOf('끝');
    const pos = sourceOffsetToParsedDocPos(doc, topLines, md, off);
    expect(doc.textBetween(pos, pos + 1)).toBe('끝');
    const inList = '- 하나\n- 둘째 항목\n';
    const parsed = parseMarkdownWithLines(inList);
    const p2 = sourceOffsetToParsedDocPos(parsed.doc, parsed.topLines, inList, inList.indexOf('항목'));
    expect(parsed.doc.textBetween(p2, p2 + 2)).toBe('항목');
  });

  it('aligns plain text against Markdown syntax', () => {
    expect(alignTextOffset('**굵게** 끝', '굵게 끝', 3)).toBe('**굵게** '.length);
    expect(alignTextOffset('[링크](u)와', '링크와', 2)).toBe('[링크](u)'.length);
    expect(alignTextOffset('# 제목', '제목', 0)).toBe('# '.length);
  });
});
