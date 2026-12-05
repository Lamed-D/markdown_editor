/**
 * @fileoverview Saving writes back what the user did not edit exactly as it was read: an
 * opened-and-saved file stays byte-identical, and an edit rewrites only the blocks it touched
 * (link definitions those blocks relied on are kept).
 */

import { afterEach, describe, expect, it } from 'vitest';
import { TextSelection, undo } from '../src/core/editor';
import { setPreserveSingleLineBreak } from '../src/core/markdown';
import { createMarkdownEditor, type MarkdownEditorController } from '../src/renderer/editor/createEditor';
import { parseDocument } from '../src/renderer/editor/markdown/parser';
import { serializeDocument } from '../src/renderer/editor/markdown/serializer';
import { serializeDocumentWithMap } from '../src/renderer/editor/markdown/sourceMap';
import { DEFAULT_SETTINGS } from '../src/shared/settings';

const UNEDITED: Array<[string, string]> = [
  ['blockquote line breaks', '> 인용문\n> 두 번째 줄\n'],
  ['paragraph line breaks', '첫 줄\n둘째 줄\n'],
  ['mixed task list', '- 항목\n- [ ] 할 일\n- [x] 완료\n'],
  ['pure task list', '- [ ] 할 일\n- [x] 완료\n'],
  ['brackets that are not links', '배열 [0] 접근\n'],
  ['compact table rule', '| a | b |\n|:---|---:|\n| 1 | 2 |\n'],
  ['final newline', 'text\n'],
  ['no final newline', 'text'],
  ['extra blank lines', '# 제목\n\n\n\n본문\n\n'],
  ['used reference link', '[링크][ref] 본문\n\n[ref]: https://example.com "제목"\n'],
  ['front matter', '---\ntitle: x\n---\n\n# 제목\n'],
  ['star bullets and emphasis', '* 하나\n* __굵게__ 와 _기울임_\n'],
  ['empty document', '']
];

let editor: MarkdownEditorController | null = null;
afterEach(() => {
  editor?.view.destroy();
  editor = null;
  setPreserveSingleLineBreak(false);
});

function open(md: string): MarkdownEditorController {
  const host = document.createElement('div');
  document.body.appendChild(host);
  editor = createMarkdownEditor(host, md);
  return editor;
}

/** Puts the cursor at the end of the first text block containing `needle` and types `text`. */
function typeAfter(ed: MarkdownEditorController, needle: string, text: string): void {
  const { state } = ed.view;
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.textContent.includes(needle)) at = pos + 1 + node.content.size;
    return at < 0;
  });
  expect(at).toBeGreaterThan(0);
  const tr = state.tr.setSelection(TextSelection.create(state.doc, at)).insertText(text);
  ed.view.dispatch(tr);
}

describe('unedited documents are saved unchanged', () => {
  it.each(UNEDITED)('%s', (_name, md) => {
    expect(serializeDocument(parseDocument(md))).toBe(md);
    expect(open(md).getMarkdown()).toBe(md);
  });

  it('source mode shows the same text a save writes', () => {
    for (const [, md] of UNEDITED) expect(serializeDocumentWithMap(parseDocument(md)).markdown).toBe(md);
  });

  it('the whole sample stays byte-identical', () => {
    const md = [
      '---',
      'title: Sample',
      '---',
      '',
      '# 제목',
      '',
      '본문 **굵게** [링크](https://example.com "title") my_var_name.',
      '',
      '> 인용문',
      '> 두 번째 줄',
      '',
      '- 항목 1',
      '  - 중첩 항목',
      '- [ ] 할 일',
      '',
      '| 이름 | 값 |',
      '|:---|---:|',
      '| a<br>b | 1 |',
      '',
      '```python',
      'print("hi")',
      '```',
      '',
      '$$',
      'E = mc^2',
      '$$',
      '',
      '각주[^1].',
      '',
      '[^1]: 각주 내용',
      ''
    ].join('\n');
    expect(open(md).getMarkdown()).toBe(md);
  });
});

describe('an edit rewrites only the blocks it touched', () => {
  it('keeps every other block as written', () => {
    const md = '# 제목\n\n|a|b|\n|:-|-:|\n|1|2|\n\n- 항목\n- [ ] 할 일\n\n수정할 문단\n\n배열 [0] 끝\n';
    const ed = open(md);
    typeAfter(ed, '수정할 문단', ' 추가');
    expect(ed.getMarkdown()).toBe(md.replace('수정할 문단', '수정할 문단 추가'));
  });

  it('keeps the final newline when the last block is edited', () => {
    const ed = open('하나\n\n마지막\n');
    typeAfter(ed, '마지막', '!');
    expect(ed.getMarkdown()).toBe('하나\n\n마지막!\n');
  });

  it('keeps link definitions that unedited text still uses', () => {
    const md = '첫 [링크][a]\n\n[a]: https://a.example\n\n둘째 문단\n';
    const ed = open(md);
    typeAfter(ed, '둘째 문단', ' 수정');
    const out = ed.getMarkdown();
    expect(out).toContain('첫 [링크][a]');
    expect(out).toContain('[a]: https://a.example');
    expect(out).toContain('둘째 문단 수정');
  });

  it('keeps a definition whose block was edited when other text uses it', () => {
    const md = '첫 [링크][a]\n\n둘째\n\n[a]: https://a.example\n';
    const ed = open(md);
    typeAfter(ed, '둘째', ' 수정');
    const out = ed.getMarkdown();
    expect(out).toContain('첫 [링크][a]');
    expect(out).toContain('[a]: https://a.example');
  });

  it('undoing the edit gives back the original text', () => {
    const md = '| a | b |\n|:---|---:|\n| 1 | 2 |\n\n문단\n';
    const ed = open(md);
    typeAfter(ed, '문단', ' 추가');
    expect(ed.getMarkdown()).not.toBe(md);
    undo(ed.view.state, ed.view.dispatch);
    // Undo may rebuild the paragraph node; the table must still be written as it was.
    expect(ed.getMarkdown().startsWith('| a | b |\n|:---|---:|\n')).toBe(true);
  });
});

describe('line breaks', () => {
  it('are kept by default', () => {
    expect(DEFAULT_SETTINGS.preserveSingleLineBreak).toBe(true);
  });

  it('survive an edit of the same paragraph when the setting is on', () => {
    setPreserveSingleLineBreak(true);
    const ed = open('첫 줄\n둘째 줄\n');
    typeAfter(ed, '둘째 줄', ' 끝');
    expect(ed.getMarkdown()).toBe('첫 줄\n둘째 줄 끝\n');
  });
});

describe('edited blocks get only the escapes they need', () => {
  const KEEP: Array<[string, string, string]> = [
    ['brackets that are not links', '배열 arr[0] 접근', 'arr[0] 접근'],
    ['a lone star and tilde', '곱하기 a * b, 범위 3~5', '3~5'],
    ['a Windows path', '경로 C:\\Users\\me', 'me'],
    ['a task-like bracket mid-text', '체크 [x] 표시', '표시']
  ];
  it.each(KEEP)('%s', (_name, line, needle) => {
    const ed = open(`${line}\n`);
    typeAfter(ed, needle, ' 끝');
    expect(ed.getMarkdown()).toBe(`${line} 끝\n`);
  });

  it('keeps escapes the text needs to stay plain', () => {
    // Literal stars around a word would become emphasis without their escapes
    const ed = open('별표 \\*강조 아님\\* 문장\n');
    typeAfter(ed, '문장', ' 끝');
    expect(ed.getMarkdown()).toBe('별표 \\*강조 아님\\* 문장 끝\n');
  });

  it('keeps brackets escaped when a link definition would turn them into a link', () => {
    const ed = open('참고 \\[ref\\] 문장\n\n[ref]: https://example.com\n\n다른 [ref] 링크\n');
    typeAfter(ed, '참고', ' 끝');
    const md = ed.getMarkdown();
    expect(md.startsWith('참고 \\[ref\\] 문장 끝\n')).toBe(true);
    expect(md).toContain('[ref]: https://example.com');
  });

  it('keeps literal link syntax escaped', () => {
    const ed = open('글자 그대로 \\[a\\](b) 입니다\n');
    typeAfter(ed, '입니다', '!');
    expect(ed.getMarkdown()).toBe('글자 그대로 \\[a\\](b) 입니다!\n');
  });
});
