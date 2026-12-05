import { afterEach, describe, expect, it } from 'vitest';
import { EditorView as CMView } from '@codemirror/view';
import { setLocale } from '../src/shared/i18n';
import type { MenuItemEntry, MenuSubmenuEntry } from '../src/renderer/ui/menu';
import { TextSelection } from '../src/core/editor';
import {
  blockToMarkdown,
  closeBlockSourceEditor,
  findBlockSourceTarget,
  isBlockSourceEditorOpen,
  replaceBlockWithMarkdown
} from '../src/renderer/editor/blockSourceEditor';
import { createMarkdownEditor, type MarkdownEditorController } from '../src/renderer/editor/createEditor';
import {
  commitRawRange,
  expandMarkSourceAtSelection,
  getRawRange
} from '../src/renderer/editor/plugins/rawMarkEditPlugin';

const editors: Array<{ editor: MarkdownEditorController; mount: HTMLElement }> = [];

function mount(md: string): MarkdownEditorController {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const editor = createMarkdownEditor(el, md, { enableTableToolbar: false });
  editors.push({ editor, mount: el });
  return editor;
}

function caretAt(editor: MarkdownEditorController, text: string, offset = 0): void {
  const { view } = editor;
  let target = -1;
  view.state.doc.descendants((node, pos) => {
    if (target >= 0) return false;
    if (node.isText && node.text?.includes(text)) target = pos + node.text.indexOf(text) + offset;
    return true;
  });
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, target)));
}

afterEach(() => {
  closeBlockSourceEditor(false);
  while (editors.length) {
    const { editor, mount: el } = editors.pop()!;
    editor.destroy();
    el.remove();
  }
});

describe('block source editing', () => {
  it('serializes the block at the cursor and replaces it with edited Markdown (one undo step)', () => {
    const editor = mount('첫 문단\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n끝');
    caretAt(editor, '1');
    const target = findBlockSourceTarget(editor.view.state)!;
    expect(target.node.type.name).toBe('table');
    expect(blockToMarkdown(target.node)).toBe('| a | b |\n| --- | --- |\n| 1 | 2 |');

    expect(replaceBlockWithMarkdown(editor.view, target, '| a | b |\n| --- | --- |\n| 1 | 3 |')).toBe(true);
    expect(editor.getMarkdown()).toContain('| 1 | 3 |');

    editor.runAction('undo');
    expect(editor.getMarkdown()).toContain('| 1 | 2 |');
  });

  it('turns a paragraph into other blocks and an emptied block into an empty paragraph', () => {
    const editor = mount('하나\n\n둘');
    caretAt(editor, '하나');
    const target = findBlockSourceTarget(editor.view.state)!;
    replaceBlockWithMarkdown(editor.view, target, '# 제목\n\n- 항목');
    expect(editor.getMarkdown()).toBe('# 제목\n\n- 항목\n\n둘');

    caretAt(editor, '둘');
    replaceBlockWithMarkdown(editor.view, findBlockSourceTarget(editor.view.state)!, '');
    expect(editor.view.state.doc.lastChild?.type.name).toBe('paragraph');
    expect(editor.view.state.doc.lastChild?.textContent).toBe('');
  });

  it('opens a panel for the block via the editBlockSource action and applies or cancels it', () => {
    const editor = mount('---\n\n문단');
    editor.runAction('editBlockSource', 0);
    expect(isBlockSourceEditorOpen()).toBe(true);
    expect(document.querySelector('.pm-block-source .cm-content')?.textContent).toBe('---');
    closeBlockSourceEditor(false);
    expect(isBlockSourceEditorOpen()).toBe(false);
    expect(editor.view.state.doc.firstChild?.type.name).toBe('horizontal_rule');
  });
});

describe('double-click opens the source of elements a single click cannot edit', () => {
  const dblclick = (el: Element | null) => {
    expect(el).not.toBeNull();
    el!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  };
  const panelText = () =>
    [...document.querySelectorAll('.pm-block-source .cm-line')].map((l) => l.textContent).join('\n');
  const setPanelText = (text: string) => {
    const cmDom = document.querySelector('.pm-block-source .cm-editor') as HTMLElement;
    const cm = CMView.findFromDOM(cmDom)!;
    cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: text } });
  };

  it('image: edits the full source including the title', () => {
    const editor = mount('앞 ![그림](a.png "제목") 뒤');
    dblclick(document.querySelector('.pm-image img'));
    expect(isBlockSourceEditorOpen()).toBe(true);
    expect(panelText()).toBe('![그림](a.png "제목")');
    setPanelText('![그림](b.png "새 제목")');
    closeBlockSourceEditor(true);
    expect(editor.getMarkdown()).toBe('앞 ![그림](b.png "새 제목") 뒤');
    editor.runAction('undo');
    expect(editor.getMarkdown()).toBe('앞 ![그림](a.png "제목") 뒤');
  });

  it('footnote reference: edits its label', () => {
    const editor = mount('본문[^1] 끝\n\n[^1]: 각주');
    dblclick(document.querySelector('.pm-footnote-ref'));
    expect(panelText()).toBe('[^1]');
    setPanelText('[^note]');
    closeBlockSourceEditor(true);
    expect(editor.getMarkdown()).toContain('본문[^note] 끝');
  });

  it('callout kind bar: edits the whole callout', () => {
    const editor = mount('> [!NOTE]\n> 알림 내용');
    dblclick(document.querySelector('.pm-callout-title'));
    expect(panelText()).toBe('> [!NOTE]\n> 알림 내용');
    setPanelText('> [!TIP]\n> 알림 내용');
    closeBlockSourceEditor(true);
    expect(editor.view.state.doc.firstChild?.attrs.kind).toBe('TIP');
  });

  it('closes and applies when clicking outside the panel; Escape still cancels', async () => {
    const editor = mount('---\n\n문단');
    dblclick(document.querySelector('.pm-hr'));
    expect(isBlockSourceEditorOpen()).toBe(true);
    // A click inside the panel keeps it open.
    await new Promise((r) => setTimeout(r, 0));
    document
      .querySelector('.pm-block-source .cm-content')!
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(isBlockSourceEditorOpen()).toBe(true);
    setPanelText('***\n\n추가 문단');
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(isBlockSourceEditorOpen()).toBe(false);
    expect(editor.getMarkdown()).toBe('---\n\n추가 문단\n\n문단');

    dblclick(document.querySelector('.pm-hr'));
    setPanelText('바뀌면 안 됨');
    const cmContent = document.querySelector('.pm-block-source .cm-content')!;
    cmContent.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(isBlockSourceEditorOpen()).toBe(false);
    expect(editor.getMarkdown()).toBe('---\n\n추가 문단\n\n문단');
  });

  it('works the same in the English UI, with English labels', () => {
    setLocale('en');
    try {
      const editor = mount('> [!NOTE]\n> body\n\n---');
      // Hover hint on a double-click target.
      const hr = document.querySelector('.pm-hr')!;
      hr.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      expect(hr.getAttribute('title')).toBe('Double-click to edit the Markdown source');

      dblclick(document.querySelector('.pm-callout-title'));
      const panel = document.querySelector('.pm-block-source')!;
      expect(panel.querySelector('.pm-block-source-title')?.textContent).toBe('Edit Block Source');
      expect(panel.querySelector('.pm-block-source-hint')?.textContent).toBe(
        'Click outside or Ctrl+Enter to apply · Esc to cancel'
      );
      const buttons = [...panel.querySelectorAll('button')].map((b) => b.textContent);
      expect(buttons).toEqual(['Cancel', 'Apply']);
      setPanelText('> [!WARNING]\n> body');
      closeBlockSourceEditor(true);
      expect(editor.view.state.doc.firstChild?.attrs.kind).toBe('WARNING');
    } finally {
      setLocale('ko');
    }
  });

  it('text: a double-click keeps selecting words (no panel)', () => {
    mount('그냥 문단');
    dblclick(document.querySelector('.ProseMirror p'));
    expect(isBlockSourceEditorOpen()).toBe(false);
  });
});

describe('formatting markers as editable Markdown', () => {
  it('expands bold into **text** and re-applies it when the cursor leaves', () => {
    const editor = mount('앞 **굵게** 뒤');
    caretAt(editor, '굵게', 1);
    expect(expandMarkSourceAtSelection(editor.view)).toBe(true);
    expect(editor.view.state.doc.textContent).toBe('앞 **굵게** 뒤');
    expect(getRawRange(editor.view.state)?.kind).toBe('inline');

    // Edit the raw text: make it italic instead of bold.
    const range = getRawRange(editor.view.state)!;
    editor.view.dispatch(editor.view.state.tr.insertText('*기울임*', range.from, range.to));
    caretAt(editor, '뒤');
    commitRawRange(editor.view);
    expect(getRawRange(editor.view.state)).toBeNull();
    expect(editor.getMarkdown()).toBe('앞 *기울임* 뒤');
  });

  it('expands a link and keeps its url editable', () => {
    const editor = mount('보기 [문서](https://a.b) 끝');
    caretAt(editor, '문서', 1);
    expandMarkSourceAtSelection(editor.view, 'link');
    expect(editor.view.state.doc.textContent).toBe('보기 [문서](https://a.b) 끝');
    const range = getRawRange(editor.view.state)!;
    editor.view.dispatch(editor.view.state.tr.insertText('[문서](https://c.d)', range.from, range.to));
    commitRawRange(editor.view);
    expect(editor.getMarkdown()).toBe('보기 [문서](https://c.d) 끝');
  });

  it('expands a heading prefix and updates the level from the edited text', () => {
    const editor = mount('## 제목\n\n본문');
    caretAt(editor, '제목');
    expect(expandMarkSourceAtSelection(editor.view, 'heading')).toBe(true);
    expect(editor.view.state.doc.firstChild?.type.name).toBe('paragraph');
    expect(editor.view.state.doc.firstChild?.textContent).toBe('## 제목');

    editor.view.dispatch(editor.view.state.tr.insertText('#', 1));
    commitRawRange(editor.view);
    const first = editor.view.state.doc.firstChild!;
    expect(first.type.name).toBe('heading');
    expect(first.attrs.level).toBe(3);
    expect(first.textContent).toBe('제목');
  });

  it('commits automatically once the cursor moves out of the expanded text', async () => {
    const editor = mount('a **b** c');
    caretAt(editor, 'b');
    expandMarkSourceAtSelection(editor.view);
    caretAt(editor, ' c', 1);
    await Promise.resolve();
    await Promise.resolve();
    expect(getRawRange(editor.view.state)).toBeNull();
    expect(editor.getMarkdown()).toBe('a **b** c');
  });
});

describe('image alignment', () => {
  const para = () => document.querySelector('.ProseMirror p') as HTMLElement;

  it('centers an image that stands alone in a paragraph by default', () => {
    mount('![그림](a.png)\n\n본문 ![작은](b.png) 사이');
    const [first, second] = [...document.querySelectorAll('.ProseMirror p')];
    expect(first.classList.contains('pm-image-align-center')).toBe(true);
    // An image inside running text is not aligned as a block.
    expect(second.classList.contains('pm-image-para')).toBe(false);
  });

  it('left / right are saved as <img align> and read back; center resets to Markdown', () => {
    const editor = mount('![그림](a.png "제목")');
    const pos = 1;
    editor.setImageAttrs(pos, { align: 'right', useHtml: true });
    expect(para().classList.contains('pm-image-align-right')).toBe(true);
    const md = editor.getMarkdown();
    expect(md).toBe('<img src="a.png" alt="그림" title="제목" align="right" />');

    const reopened = mount(md);
    const img = reopened.view.state.doc.firstChild?.firstChild;
    expect(img?.attrs.align).toBe('right');
    expect(reopened.getMarkdown()).toBe(md);

    editor.setImageAttrs(pos, { align: null, useHtml: false });
    expect(editor.getMarkdown()).toBe('![그림](a.png "제목")');
    expect(para().classList.contains('pm-image-align-center')).toBe(true);
  });

  it('lays out several images in one paragraph side by side, and line-broken images one per row', () => {
    mount('![a](a.png) ![b](b.png)\n\n![a](a.png) ![b](b.png) ![c](c.png)\n\n![a](a.png)  \n![b](b.png)');
    const [two, three, lines] = [...document.querySelectorAll('.ProseMirror p')];
    expect([...two.classList]).toEqual(
      expect.arrayContaining(['pm-image-para', 'pm-image-align-center', 'pm-image-cols-2'])
    );
    expect(three.classList.contains('pm-image-cols-3')).toBe(true);
    expect(lines.classList.contains('pm-image-para')).toBe(true);
    expect(lines.classList.contains('pm-image-multi')).toBe(false);
  });

  it('uses a shared left/right alignment, and center when the images disagree', () => {
    mount(
      '<img src="a.png" align="right" /> <img src="b.png" align="right" />\n\n<img src="a.png" align="left" /> <img src="b.png" align="right" />'
    );
    const [same, mixed] = [...document.querySelectorAll('.ProseMirror p')];
    expect(same.classList.contains('pm-image-align-right')).toBe(true);
    expect(mixed.classList.contains('pm-image-align-center')).toBe(true);
  });

  it('shows tables written back to back side by side; a paragraph between keeps them stacked', () => {
    const t = (x: string) => `| ${x} | v |\n| --- | --- |\n| 1 | 2 |`;
    mount(`${t('A')}\n\n${t('B')}\n\n사이 문단\n\n${t('C')}`);
    const tables = [...document.querySelectorAll('.ProseMirror table')];
    expect(tables[0].classList.contains('pm-table-run-2')).toBe(true);
    expect(tables[1].classList.contains('pm-table-run-2')).toBe(true);
    expect(tables[2].classList.contains('pm-table-run')).toBe(false);
  });

  it('offers Align Image ▸ Left / Center (default) / Right in the image context menu', async () => {
    const { buildEditorMenu } = await import('../src/renderer/contextMenus/editorMenu');
    const editor = mount('![그림](a.png)');
    const info = editor.getContextInfo(document.querySelector('.pm-image img'));
    expect(info.image?.align).toBeNull();
    const setImageAlign = (pos: number, align: string) =>
      editor.setImageAttrs(pos, align === 'center' ? { align: null } : { align, useHtml: true });
    const actions = new Proxy({ setImageAlign } as Record<string, unknown>, {
      get: (target, key) => (key in target ? target[key as string] : () => undefined)
    });
    const menu = buildEditorMenu({
      info,
      payload: { selectionText: '', misspelledWord: '', dictionarySuggestions: [], linkURL: '' },
      actions: actions as never,
      shortcut: () => undefined
    });
    const alignMenu = menu.find((e) => e.type === 'submenu' && e.label === '이미지 정렬') as MenuSubmenuEntry;
    const items = alignMenu.items as MenuItemEntry[];
    expect(items.map((i) => i.label)).toEqual(['왼쪽', '가운데 (기본)', '오른쪽']);
    expect(items.map((i) => Boolean(i.checked))).toEqual([false, true, false]);
    void items[0].run();
    expect(editor.getMarkdown()).toBe('<img src="a.png" alt="그림" align="left" />');
  });
});

describe('code blocks are edited directly', () => {
  it('make the code editor its own editing host (clicks and keys go to CodeMirror, not the document)', () => {
    mount('앞\n\n```text\nalpha beta\n```\n\n뒤');
    const fences = document.querySelector('.pm-fences') as HTMLElement;
    expect(fences.getAttribute('contenteditable')).toBe('false');
    expect(fences.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('true');
  });

  it('typing in the code editor changes only the code block', () => {
    const editor = mount('앞\n\n```text\nalpha beta\n```\n\n뒤');
    const cm = CMView.findFromDOM(document.querySelector('.pm-fences .cm-editor') as HTMLElement)!;
    cm.dispatch({ changes: { from: 'alpha'.length, to: 'alpha'.length, insert: 'X' } });
    cm.dispatch({ changes: { from: 0, to: 1 } });
    expect(editor.getMarkdown()).toBe('앞\n\n```text\nlphaX beta\n```\n\n뒤');
  });

  it('keeps focus in an embedded editor when the document re-renders after its edit', () => {
    const editor = mount('앞\n\n```text\nalpha\n```');
    const cm = CMView.findFromDOM(document.querySelector('.pm-fences .cm-editor') as HTMLElement)!;
    cm.focus();
    expect(document.activeElement).toBe(cm.contentDOM);
    cm.dispatch({ changes: { from: 5, insert: '!' } });
    expect(editor.getMarkdown()).toContain('alpha!');
    expect(document.activeElement).toBe(cm.contentDOM);
  });
});

describe('embedded CodeMirror key bindings', () => {
  it('leave Ctrl+/ to the app (source mode toggle) instead of toggling a comment', async () => {
    const { appDefaultKeymap } = await import('../src/renderer/editor/cmKeymaps');
    expect(appDefaultKeymap.some((b) => b.key === 'Mod-/')).toBe(false);
    expect(appDefaultKeymap.some((b) => b.key === 'Enter')).toBe(true);
  });
});

describe('source mode round trip keeps the rendered state', () => {
  it('restores the captured state (selection and undo history) when the source was not edited', () => {
    const editor = mount('하나\n\n둘');
    editor.view.dispatch(editor.view.state.tr.insertText('!', 3));
    caretAt(editor, '둘', 1);
    const captured = editor.getState();
    editor.setMarkdown(editor.getMarkdown()); // what leaving source mode used to do
    editor.setState(captured);
    expect(editor.view.state.selection.head).toBe(captured.selection.head);
    editor.runAction('undo');
    expect(editor.getMarkdown()).toBe('하나\n\n둘');
  });
});
