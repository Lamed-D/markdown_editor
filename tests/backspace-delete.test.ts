import { afterEach, describe, expect, it } from 'vitest';
import { NodeSelection, TextSelection } from '../src/core/editor';
import { createMarkdownEditor, type MarkdownEditorController } from '../src/renderer/editor/createEditor';

const editors: Array<{ editor: MarkdownEditorController; mount: HTMLElement }> = [];

function mount(md: string): MarkdownEditorController {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const editor = createMarkdownEditor(el, md, { enableTableToolbar: false });
  editors.push({ editor, mount: el });
  return editor;
}

/** Puts the caret at `offset` characters into the first text node containing `text`. */
function caretAt(editor: MarkdownEditorController, text: string, offset = 0): number {
  const { view } = editor;
  let target = -1;
  view.state.doc.descendants((node, pos) => {
    if (target >= 0) return false;
    if (node.isText && node.text?.includes(text)) target = pos + node.text.indexOf(text) + offset;
    return true;
  });
  if (target < 0) throw new Error(`text not found: ${text}`);
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, target)));
  return target;
}

/** Caret at the start of the `index`-th top-level block (must be a textblock). */
function caretInBlock(editor: MarkdownEditorController, index: number): number {
  const { view } = editor;
  let pos = 0;
  for (let i = 0; i < index; i++) pos += view.state.doc.child(i).nodeSize;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 1)));
  return pos + 1;
}

function press(editor: MarkdownEditorController, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  editor.view.dom.dispatchEvent(event);
  return event;
}

const md = (editor: MarkdownEditorController) => editor.getMarkdown().trim();

afterEach(() => {
  while (editors.length) {
    const { editor, mount: el } = editors.pop()!;
    editor.destroy();
    el.remove();
  }
});

describe('Backspace inside text', () => {
  it('deletes the character before the caret and keeps the caret there', () => {
    const editor = mount('hello world');
    const pos = caretAt(editor, 'world', 2);
    const ev = press(editor, 'Backspace');
    expect(ev.defaultPrevented).toBe(true);
    expect(md(editor)).toBe('hello wrld');
    expect(editor.view.state.selection.from).toBe(pos - 1);
  });

  it('deletes a whole emoji (surrogate pair)', () => {
    const editor = mount('a😀b');
    caretAt(editor, 'a😀b', 3);
    press(editor, 'Backspace');
    expect(md(editor)).toBe('ab');
    caretAt(editor, 'ab', 1);
    editor.view.dispatch(editor.view.state.tr.insertText('😀'));
    caretAt(editor, 'a😀b', 1);
    press(editor, 'Delete');
    expect(md(editor)).toBe('ab');
  });
});

describe('Backspace at block boundaries', () => {
  it('joins with the previous paragraph', () => {
    const editor = mount('one\n\ntwo');
    caretInBlock(editor, 1);
    press(editor, 'Backspace');
    expect(md(editor)).toBe('onetwo');
    expect(editor.view.state.selection.from).toBe(4);
  });

  it('merges a paragraph after a list into the last list item', () => {
    const editor = mount('- a\n- b\n\ntext');
    caretInBlock(editor, 1);
    const ev = press(editor, 'Backspace');
    expect(ev.defaultPrevented).toBe(true);
    expect(md(editor)).toBe('- a\n- btext');
    const { $from } = editor.view.state.selection;
    expect($from.parent.textContent).toBe('btext');
    expect($from.parentOffset).toBe(1);
  });

  it('removes an empty paragraph after a list and moves to the end of the last item', () => {
    const editor = mount('- a\n- b\n\nx');
    caretInBlock(editor, 1);
    press(editor, 'Backspace'); // "x" → join
    expect(md(editor)).toBe('- a\n- bx');
    press(editor, 'Backspace'); // deletes "b"
    expect(md(editor)).toBe('- a\n- x');
  });

  it('merges into the last paragraph of a blockquote', () => {
    const editor = mount('> quote\n\nafter');
    caretInBlock(editor, 1);
    press(editor, 'Backspace');
    expect(md(editor)).toBe('> quoteafter');
  });

  it('removes an empty line after a code block and selects the block', () => {
    const editor = mount('```\ncode\n```\n\nx');
    caretAt(editor, 'x', 1);
    press(editor, 'Backspace'); // removes "x"
    expect(editor.view.state.doc.childCount).toBe(2);
    press(editor, 'Backspace'); // empty line → removed, code block selected
    expect(editor.view.state.doc.childCount).toBe(1);
    expect(editor.view.state.selection).toBeInstanceOf(NodeSelection);
    expect(md(editor)).toBe('```\ncode\n```');
  });

  it('selects a code block instead of merging text into it', () => {
    const editor = mount('```\ncode\n```\n\ntext');
    caretInBlock(editor, 1);
    press(editor, 'Backspace');
    expect(editor.view.state.selection).toBeInstanceOf(NodeSelection);
    expect(md(editor)).toBe('```\ncode\n```\n\ntext');
  });

  it('moves into the table instead of merging, and never merges table cells', () => {
    const editor = mount('| a | b |\n| --- | --- |\n| 1 | 2 |\n\ntext');
    caretInBlock(editor, 1);
    press(editor, 'Backspace');
    expect(editor.view.state.selection.$from.parent.textContent).toBe('2');
    const before = md(editor);
    caretAt(editor, '2', 0);
    const ev = press(editor, 'Backspace');
    expect(ev.defaultPrevented).toBe(true);
    expect(md(editor)).toBe(before);
  });

  it('claims Backspace at the start of the document (no native editing)', () => {
    const editor = mount('first');
    caretInBlock(editor, 0);
    const ev = press(editor, 'Backspace');
    expect(ev.defaultPrevented).toBe(true);
    expect(md(editor)).toBe('first');
  });

  it('handles Ctrl+Backspace at a block start in the model', () => {
    const editor = mount('one\n\ntwo');
    caretInBlock(editor, 1);
    const ev = press(editor, 'Backspace', { ctrlKey: true });
    expect(ev.defaultPrevented).toBe(true);
    expect(md(editor)).toBe('onetwo');
  });
});

describe('Delete at block boundaries', () => {
  it('joins the next paragraph', () => {
    const editor = mount('one\n\ntwo');
    caretAt(editor, 'one', 3);
    const ev = press(editor, 'Delete');
    expect(ev.defaultPrevented).toBe(true);
    expect(md(editor)).toBe('onetwo');
    expect(editor.view.state.selection.from).toBe(4);
  });

  it('deletes a following horizontal rule', () => {
    const editor = mount('one\n\n---\n\ntwo');
    caretAt(editor, 'one', 3);
    press(editor, 'Delete');
    expect(md(editor)).toBe('one\n\ntwo');
  });

  it('pulls up the first list item text', () => {
    const editor = mount('one\n\n- a\n- b');
    caretAt(editor, 'one', 3);
    press(editor, 'Delete');
    expect(md(editor)).toBe('onea\n\n- b');
  });

  it('removes a list left empty', () => {
    const editor = mount('one\n\n- a');
    caretAt(editor, 'one', 3);
    press(editor, 'Delete');
    expect(md(editor)).toBe('onea');
  });
});

describe('DOM ↔ model caret mapping', () => {
  it('round-trips every position through domAtPos / posAtDOM', async () => {
    const editor = mount('# Title\n\nsome **bold** and [link](http://x.y) text\n\n\n\nend');
    const { view } = editor;
    view.focus();
    await new Promise((r) => setTimeout(r, 0));
    // Insert an empty paragraph to cover the `<br>` case
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, view.state.schema.nodes.paragraph.create()));

    const positions: number[] = [];
    view.state.doc.descendants((node, pos) => {
      if (node.isTextblock) {
        for (let p = pos + 1; p <= pos + 1 + node.content.size; p++) positions.push(p);
        return false;
      }
      return true;
    });
    for (const p of positions) {
      // Caret here so the marker widgets around it are rendered too
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, p)));
      const { node, offset } = view.domAtPos(p);
      expect(view.posAtDOM(node, offset), `pos ${p}`).toBe(p);
    }
  });

  it('resolves element carets inside the textblock', () => {
    const editor = mount('ab **cd** ef\n\nnext');
    const { view } = editor;
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, view.state.schema.nodes.paragraph.create()));
    const paras = view.dom.querySelectorAll('p');
    const p = paras[0];
    // End of the first paragraph as an element caret
    expect(view.posAtDOM(p, p.childNodes.length)).toBe(1 + 'ab cd ef'.length);
    expect(view.posAtDOM(p, 0)).toBe(1);
    // After the bold text, expressed on the <strong> element
    const strong = p.querySelector('strong')!;
    expect(view.posAtDOM(strong, strong.childNodes.length)).toBe(1 + 'ab cd'.length);
    // Empty paragraph `<p><br></p>`: content start, not the position before the block
    const empty = paras[paras.length - 1];
    const emptyStart = view.state.doc.content.size - 1;
    expect(view.posAtDOM(empty, 0)).toBe(emptyStart);
    expect(view.posAtDOM(empty, empty.childNodes.length)).toBe(emptyStart);
  });
});

describe('Undo (Ctrl+Z)', () => {
  it('undoes and redoes deletions', () => {
    const editor = mount('one\n\ntwo');
    caretInBlock(editor, 1);
    press(editor, 'Backspace');
    expect(md(editor)).toBe('onetwo');
    const ev = press(editor, 'z', { ctrlKey: true });
    expect(ev.defaultPrevented).toBe(true);
    expect(md(editor)).toBe('one\n\ntwo');
    press(editor, 'y', { ctrlKey: true });
    expect(md(editor)).toBe('onetwo');
  });

  it('undoes and redoes block joins (list merge, Delete join)', () => {
    const editor = mount('- a\n- b\n\ntext\n\nmore');
    caretAt(editor, 'text', 0);
    press(editor, 'Backspace');
    expect(md(editor)).toBe('- a\n- btext\n\nmore');
    press(editor, 'z', { ctrlKey: true });
    expect(md(editor)).toBe('- a\n- b\n\ntext\n\nmore');
    press(editor, 'y', { ctrlKey: true });
    expect(md(editor)).toBe('- a\n- btext\n\nmore');

    // (separate editor: edits within 500 ms are grouped into one undo step)
    const other = mount('- a\n- b\n\nmore');
    caretAt(other, 'b', 1);
    press(other, 'Delete');
    expect(md(other)).toBe('- a\n- bmore');
    press(other, 'z', { ctrlKey: true });
    expect(md(other)).toBe('- a\n- b\n\nmore');
    press(other, 'y', { ctrlKey: true });
    expect(md(other)).toBe('- a\n- bmore');
  });

  it('claims Ctrl+Z even with nothing to undo (native undo must not run)', () => {
    const editor = mount('text');
    const ev = press(editor, 'z', { ctrlKey: true });
    expect(ev.defaultPrevented).toBe(true);
    expect(md(editor)).toBe('text');
  });

  it('blocks native historyUndo input events', () => {
    const editor = mount('text');
    const ev = new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true });
    editor.view.dom.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});
