import { afterEach, describe, expect, it } from 'vitest';
import { TextSelection } from '../src/core/editor';
import { setPreserveSingleLineBreak } from '../src/core/markdown';
import { createMarkdownEditor, type MarkdownEditorController } from '../src/renderer/editor/createEditor';
import { texToMathML } from '../src/renderer/editor/math/mathjaxEngine';
import { mergeAppSettings } from '../src/shared/settings';
import { extractFrontMatterProperty } from '../src/shared/htmlSanitize';

const editors: MarkdownEditorController[] = [];
const make = (md: string) => {
  const mount = document.createElement('div');
  document.body.appendChild(mount);
  const ed = createMarkdownEditor(mount, md, { enableTableToolbar: false });
  editors.push(ed);
  return { ed, mount };
};

afterEach(() => {
  setPreserveSingleLineBreak(false);
  while (editors.length) editors.pop()?.destroy();
  document.body.innerHTML = '';
});

describe('공백 및 줄바꿈', () => {
  it('folds single line breaks on screen when "단일 줄바꿈 유지" is off, keeps them when on', () => {
    const md = '첫 줄\n둘째 줄\n';
    const folded = make(md).ed;
    expect(folded.view.state.doc.textContent).toBe('첫 줄 둘째 줄');
    // Opening and saving never rewrites the file, whatever the setting.
    expect(folded.getMarkdown()).toBe(md);

    setPreserveSingleLineBreak(true);
    const kept = make(md).ed;
    expect(kept.view.state.doc.textContent).toBe('첫 줄\n둘째 줄');
    expect(kept.getMarkdown()).toBe(md);
  });

  it('shows <br/> markers and first-line indent only when enabled', () => {
    const { ed, mount } = make('위  \n아래');
    expect(mount.querySelectorAll('.pm-br-marker').length).toBe(0);
    ed.applySettings(mergeAppSettings({ visibleBr: true, indentFirstLine: true }));
    expect(mount.querySelectorAll('.pm-br-marker').length).toBe(1);
    expect(mount.classList.contains('indent-first-line')).toBe(true);
    ed.applySettings(mergeAppSettings({ visibleBr: false, indentFirstLine: false }));
    expect(mount.querySelectorAll('.pm-br-marker').length).toBe(0);
  });
});

describe('링크 참조 (insert link / image by URL)', () => {
  it('inserts a link with text and title, or links the selection', () => {
    const { ed } = make('앞 뒤');
    ed.view.dispatch(ed.view.state.tr.setSelection(TextSelection.create(ed.view.state.doc, 3)));
    ed.insertLink({ href: 'https://example.com', text: '예시', title: '설명' });
    expect(ed.getMarkdown()).toContain('[예시](https://example.com "설명")');

    ed.view.dispatch(ed.view.state.tr.setSelection(TextSelection.create(ed.view.state.doc, 1, 2)));
    ed.insertLink({ href: './other.md' });
    expect(ed.getMarkdown()).toContain('[앞](./other.md)');
  });

  it('inserts a web image by URL', async () => {
    const { ed } = make('');
    await ed.insertImageFromSource({ src: 'https://example.com/a.png', alt: '그림' });
    expect(ed.getMarkdown()).toContain('![그림](https://example.com/a.png)');
  });
});

describe('수식 도구 → MathML로 복사', () => {
  it('converts TeX to MathML', async () => {
    const mml = await texToMathML('\\frac{a}{b}', true);
    expect(mml).toContain('<math');
    expect(mml).toContain('<mfrac');
  }, 30000);
});

describe('front matter keys', () => {
  it('reads generic keys and app-prefixed variants written by other editors', () => {
    expect(extractFrontMatterProperty('---\ncopy-images-to: ./img\n---\n', 'copy-images-to')).toBe('./img');
    expect(extractFrontMatterProperty('---\nmyapp-copy-images-to: ./assets\n---\n', 'copy-images-to')).toBe('./assets');
    expect(extractFrontMatterProperty('---\ntitle: x\n---\n', 'copy-images-to')).toBeNull();
  });
});
