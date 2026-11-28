import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../src/renderer/editor/markdown/parser';
import { serializeMarkdown } from '../src/renderer/editor/markdown/serializer';

describe('Markdown parse & serialize round-trip', () => {
  it('round-trips headings, paragraphs, blockquotes, and inline marks', () => {
    const md = [
      '# 제목 1',
      '',
      '일반 문단에 **굵게**, *기울임*, `코드`, ~~취소선~~, ==형광펜==, [링크](https://example.com) 포함.',
      '',
      '> 인용문 한 줄'
    ].join('\n');

    const doc = parseMarkdown(md);
    expect(doc.child(0).type.name).toBe('heading');
    expect(doc.child(0).attrs.level).toBe(1);
    expect(doc.child(2).type.name).toBe('blockquote');

    const out = serializeMarkdown(doc);
    expect(out).toContain('# 제목 1');
    expect(out).toContain('**굵게**');
    expect(out).toContain('*기울임*');
    expect(out).toContain('`코드`');
    expect(out).toContain('~~취소선~~');
    expect(out).toContain('==형광펜==');
    expect(out).toContain('[링크](https://example.com)');
    expect(out).toContain('> 인용문 한 줄');
  });

  it('round-trips bullet, ordered, and task lists', () => {
    const md = [
      '- 항목 1',
      '- 항목 2',
      '',
      '1. 첫째',
      '2. 둘째',
      '',
      '- [x] 완료됨',
      '- [ ] 미완료'
    ].join('\n');

    const doc = parseMarkdown(md);
    expect(doc.child(0).type.name).toBe('bullet_list');
    expect(doc.child(1).type.name).toBe('ordered_list');
    expect(doc.child(2).type.name).toBe('task_list');
    expect(doc.child(2).child(0).attrs.checked).toBe(true);
    expect(doc.child(2).child(1).attrs.checked).toBe(false);

    const out = serializeMarkdown(doc);
    expect(out).toContain('- [x] 완료됨');
    expect(out).toContain('- [ ] 미완료');
  });

  it('round-trips fenced code blocks, images, inline math, math blocks, and GFM tables with alignment', () => {
    const md = [
      '```ts',
      'const x = 1;',
      '```',
      '',
      '이미지와 수식 ![alt](https://example.com/a.png) 그리고 $E=mc^2$ 입니다.',
      '',
      '$$',
      'a^2 + b^2 = c^2',
      '$$',
      '',
      '| 왼쪽 | 가운데 | 오른쪽 |',
      '| :--- | :---: | ---: |',
      '| A | B | C |'
    ].join('\n');

    const doc = parseMarkdown(md);
    const out = serializeMarkdown(doc);

    expect(out).toContain('```ts\nconst x = 1;\n```');
    expect(out).toContain('![alt](https://example.com/a.png)');
    expect(out).toContain('$E=mc^2$');
    expect(out).toContain('$$\na^2 + b^2 = c^2\n$$');
    expect(out).toContain('| 왼쪽 | 가운데 | 오른쪽 |');
    expect(out).toContain('| :--- | :---: | ---: |');
    expect(out).toContain('| A | B | C |');
  });
});
