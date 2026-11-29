import { afterEach, describe, expect, it } from 'vitest';
import { TextSelection } from '../src/core/editor';
import {
  blockToMarkdown,
  closeBlockSourceEditor,
  findBlockSourceTarget,
  isBlockSourceEditorOpen,
  replaceBlockWithMarkdown
} from '../src/renderer/editor/blockSourceEditor';
import { createMarkdownEditor, type MarkdownEditorController } from '../src/renderer/editor/createEditor';
import { commitRawRange, expandMarkSourceAtSelection, getRawRange } from '../src/renderer/editor/plugins/rawMarkEditPlugin';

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
