import { describe, expect, it } from 'vitest';
import { createMarkdownEditor } from '../src/renderer/editor/createEditor';
import { parseMarkdown } from '../src/renderer/editor/markdown/parser';
import { serializeMarkdown } from '../src/renderer/editor/markdown/serializer';
import {
  getSearchSummary,
  replaceAllMatches,
  replaceCurrentMatch,
  stepSearchMatch,
  updateSearchQuery
} from '../src/renderer/editor/plugins/searchPlugin';

describe('Extended features', () => {
  it('round-trips front matter, toc, callouts, footnotes, underline, sup, and sub', () => {
    const md = [
      '---',
      'title: 확장 문법 테스트',
      '---',
      '',
      '[toc]',
      '',
      '# 첫 번째 제목',
      '',
      '<u>밑줄</u>, 위첨자^2^, 아래첨자~2~, 각주[^n1] 테스트입니다.',
      '',
      '> [!WARNING]',
      '> 주의 알림 블록 내용입니다.',
      '',
      '[^n1]: 첫 번째 각주 설명'
    ].join('\n');

    const doc = parseMarkdown(md);
    expect(doc.child(0).type.name).toBe('front_matter');
    expect(doc.child(1).type.name).toBe('toc');
    expect(doc.child(4).type.name).toBe('callout');
    expect(doc.child(4).attrs.kind).toBe('WARNING');
    expect(doc.child(5).type.name).toBe('footnote_def');

    const out = serializeMarkdown(doc);
    expect(out).toContain('title: 확장 문법 테스트');
    expect(out).toContain('[toc]');
    expect(out).toContain('<u>밑줄</u>');
    expect(out).toContain('^2^');
    expect(out).toContain('~2~');
    expect(out).toContain('[^n1]');
    expect(out).toContain('> [!WARNING]');
    expect(out).toContain('[^n1]: 첫 번째 각주 설명');
  });

  it('mounts TocView with live document headings and supports find/replace', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);

    const editor = createMarkdownEditor(
      mount,
      '[toc]\n\n# 소개\n\n테스트 단어 하나와 테스트 단어 둘.\n\n## 세부 항목',
      { enableTableToolbar: false }
    );

    const tocLinks = Array.from(mount.querySelectorAll('.pm-toc-link')).map((el) => el.textContent);
    expect(tocLinks).toEqual(['소개', '세부 항목']);

    // Search & replace
    updateSearchQuery(editor.view, { query: '테스트', caseSensitive: false, wholeWord: false, regex: false });
    expect(getSearchSummary(editor.view.state)).toEqual({ current: 1, total: 2 });

    stepSearchMatch(editor.view, 1);
    expect(getSearchSummary(editor.view.state)).toEqual({ current: 2, total: 2 });

    replaceCurrentMatch(editor.view, '검증');
    expect(editor.getMarkdown()).toContain('테스트 단어 하나와 검증 단어 둘');

    updateSearchQuery(editor.view, { query: '단어' });
    const count = replaceAllMatches(editor.view, '문구');
    expect(count).toBe(2);
    expect(editor.getMarkdown()).toContain('테스트 문구 하나와 검증 문구 둘');

    editor.destroy();
    mount.remove();
  });

  it('toggles focus mode, typewriter mode, and read-only mode cleanly', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const editor = createMarkdownEditor(mount, '# 제목\n\n본문 내용', { enableTableToolbar: false });

    editor.setFocusMode(true);
    expect(mount.classList.contains('is-focus-mode')).toBe(true);

    editor.setTypewriterMode(true);
    expect(mount.classList.contains('is-typewriter-mode')).toBe(true);

    editor.setReadOnly(true);
    expect(mount.classList.contains('is-readonly-mode')).toBe(true);
    expect(editor.view.editable).toBe(false);

    editor.setReadOnly(false);
    expect(editor.view.editable).toBe(true);

    editor.destroy();
    mount.remove();
  });
});
