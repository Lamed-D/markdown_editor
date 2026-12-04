import { afterEach, describe, expect, it } from 'vitest';
import { TextSelection, redo, toggleMark, undo, type DocNode } from '../src/core/editor';
import { createMarkdownEditor, type MarkdownEditorController } from '../src/renderer/editor/createEditor';

const editors: Array<{ editor: MarkdownEditorController; mount: HTMLElement }> = [];

function mount(md: string): MarkdownEditorController {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const editor = createMarkdownEditor(el, md, { enableTableToolbar: false });
  editors.push({ editor, mount: el });
  return editor;
}

/** Document position `offset` characters into the first text node containing `text`. */
function posOf(editor: MarkdownEditorController, text: string, offset = 0): number {
  let target = -1;
  editor.view.state.doc.descendants((node, pos) => {
    if (target >= 0) return false;
    if (node.isText && node.text?.includes(text)) target = pos + node.text.indexOf(text) + offset;
    return true;
  });
  if (target < 0) throw new Error(`text not found: ${text}`);
  return target;
}

function select(editor: MarkdownEditorController, anchor: number, head = anchor): void {
  const { view } = editor;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, anchor, head)));
}

function press(editor: MarkdownEditorController, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  editor.view.dom.dispatchEvent(event);
  return event;
}

const md = (editor: MarkdownEditorController) => editor.getMarkdown().trim();

/** Compact structural dump, e.g. `doc(paragraph("a"),paragraph("d"))`. */
function shape(node: DocNode): string {
  if (node.isText) {
    const marks = node.marks.map((m) => m.type.name).join(',');
    return JSON.stringify(node.text) + (marks ? `<${marks}>` : '');
  }
  const kids: string[] = [];
  node.forEach((child) => kids.push(shape(child)));
  return `${node.type.name}(${kids.join(',')})`;
}

/** Fails when inline content sits outside a textblock or a block sits inside one. */
function expectValid(doc: DocNode): void {
  const check = (node: DocNode): void => {
    node.forEach((child) => {
      if (node.isTextblock) {
        expect(child.isInline, `${child.type.name} inside ${node.type.name}`).toBe(true);
      } else {
        expect(child.isInline, `${child.type.name} inside ${node.type.name}`).toBe(false);
      }
      if (!child.isText && !child.isLeaf) check(child);
    });
  };
  check(doc);
}

const strong = (editor: MarkdownEditorController) => editor.view.state.schema.marks.strong;

afterEach(() => {
  while (editors.length) {
    const { editor, mount: el } = editors.pop()!;
    editor.destroy();
    el.remove();
  }
});

describe('marking part of a text run', () => {
  it('bolding the start of a run keeps the rest of the run', () => {
    const editor = mount('hello world');
    const start = posOf(editor, 'hello');
    select(editor, start, start + 4);
    toggleMark(strong(editor))(editor.view.state, editor.view.dispatch);
    expect(md(editor)).toBe('**hell**o world');
  });

  it('bolding the middle of a run keeps both sides', () => {
    const editor = mount('hello world');
    const start = posOf(editor, 'hello');
    select(editor, start + 2, start + 7);
    toggleMark(strong(editor))(editor.view.state, editor.view.dispatch);
    expect(editor.view.state.doc.textContent).toBe('hello world');
    expect(shape(editor.view.state.doc)).toBe('doc(paragraph("he","llo w"<strong>,"orld"))');
  });

  it('nodeAfter in the middle of a text node is the rest of that node', () => {
    const editor = mount('hello world');
    const start = posOf(editor, 'hello');
    expect(editor.view.state.doc.resolve(start + 2).nodeAfter?.text).toBe('llo world');
  });
});

describe('undo of a deletion that spans blocks', () => {
  it('restores both paragraphs exactly, and redo deletes again', () => {
    const editor = mount('ab\n\ncd');
    const { view } = editor;
    const original = view.state.doc;
    const from = posOf(editor, 'ab', 1);
    const to = posOf(editor, 'cd', 1);
    select(editor, from, to);
    view.dispatch(view.state.tr.deleteSelection());
    expect(shape(view.state.doc)).toBe('doc(paragraph("ad"))');

    undo(view.state, view.dispatch);
    expect(shape(view.state.doc)).toBe('doc(paragraph("ab"),paragraph("cd"))');
    expect(view.state.doc.eq(original)).toBe(true);
    expect(view.state.selection.from).toBe(from);
    expect(view.state.selection.to).toBe(to);

    redo(view.state, view.dispatch);
    expect(shape(view.state.doc)).toBe('doc(paragraph("ad"))');
    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(original)).toBe(true);
  });

  it('restores list items exactly', () => {
    const editor = mount('- ab\n- cd\n- ef\n\ntail');
    const { view } = editor;
    const original = view.state.doc;
    select(editor, posOf(editor, 'ab', 1), posOf(editor, 'cd', 1));
    view.dispatch(view.state.tr.deleteSelection());
    expectValid(view.state.doc);
    expect(view.state.doc.textContent).toBe('adeftail');

    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(original)).toBe(true);
    expect(md(editor)).toBe('- ab\n- cd\n- ef\n\ntail');

    redo(view.state, view.dispatch);
    expectValid(view.state.doc);
    expect(view.state.doc.textContent).toBe('adeftail');
  });

  it('restores a deletion running from a list item into a following paragraph', () => {
    const editor = mount('- ab\n- cd\n\ntail text');
    const { view } = editor;
    const original = view.state.doc;
    select(editor, posOf(editor, 'cd', 1), posOf(editor, 'tail', 2));
    view.dispatch(view.state.tr.deleteSelection());
    expectValid(view.state.doc);
    expect(view.state.doc.textContent).toBe('abcil text');

    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(original)).toBe(true);
  });

  it('restores a deletion across three paragraphs', () => {
    const editor = mount('one\n\ntwo\n\nthree\n\nfour');
    const { view } = editor;
    const original = view.state.doc;
    select(editor, posOf(editor, 'one', 1), posOf(editor, 'three', 2));
    view.dispatch(view.state.tr.deleteSelection());
    expect(md(editor)).toBe('oree\n\nfour');
    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(original)).toBe(true);
  });
});

describe('Enter with a selection inside a list item', () => {
  it('splits a bullet item at the selection without touching the next block', () => {
    const editor = mount('- abcdef\n\nafter text');
    select(editor, posOf(editor, 'abcdef', 2), posOf(editor, 'abcdef', 4));
    press(editor, 'Enter');
    expect(md(editor)).toBe('- ab\n- ef\n\nafter text');
    expect(editor.view.state.selection.from).toBe(posOf(editor, 'ef'));
    expect(editor.view.state.selection.empty).toBe(true);
  });

  it('splits a task item at the selection without touching the next block', () => {
    const editor = mount('- [x] abcdef\n\nafter text');
    select(editor, posOf(editor, 'abcdef', 2), posOf(editor, 'abcdef', 4));
    press(editor, 'Enter');
    expect(md(editor)).toBe('- [x] ab\n- [ ] ef\n\nafter text');
  });

  it('a selection across two items does not bring deleted text back', () => {
    const editor = mount('- abcdef\n- ghijkl\n\nafter text');
    select(editor, posOf(editor, 'abcdef', 2), posOf(editor, 'ghijkl', 3));
    press(editor, 'Enter');
    expectValid(editor.view.state.doc);
    expect(md(editor)).toBe('- ab\n- jkl\n\nafter text');
    expect(editor.view.state.selection.from).toBe(posOf(editor, 'jkl'));
  });
});

describe('inline content over a multi-block selection', () => {
  it('typing joins the two paragraphs around the typed text', () => {
    const editor = mount('ab\n\ncd');
    const { view } = editor;
    const original = view.state.doc;
    const from = posOf(editor, 'ab', 1);
    select(editor, from, posOf(editor, 'cd', 1));
    view.dispatch(view.state.tr.insertText('X'));
    expect(shape(view.state.doc)).toBe('doc(paragraph("aXd"))');
    expect(view.state.selection.from).toBe(from + 1);

    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(original)).toBe(true);
    redo(view.state, view.dispatch);
    expect(shape(view.state.doc)).toBe('doc(paragraph("aXd"))');
  });

  it('typing over a selection across list items keeps the document valid', () => {
    const editor = mount('- ab\n- cd\n- ef');
    const { view } = editor;
    const original = view.state.doc;
    select(editor, posOf(editor, 'ab', 1), posOf(editor, 'cd', 1));
    view.dispatch(view.state.tr.insertText('X'));
    expectValid(view.state.doc);
    expect(md(editor)).toBe('- aXd\n- ef');

    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(original)).toBe(true);
  });

  it('typing over a selection from a paragraph into a list keeps the document valid', () => {
    const editor = mount('ab\n\n- cd\n- ef');
    const { view } = editor;
    const original = view.state.doc;
    select(editor, posOf(editor, 'ab', 1), posOf(editor, 'cd', 1));
    view.dispatch(view.state.tr.insertText('X'));
    expectValid(view.state.doc);
    expect(md(editor)).toBe('aXd\n\n- ef');

    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(original)).toBe(true);
  });
});

describe('undo of mark changes', () => {
  it('undoing "unbold" restores the bold', () => {
    const editor = mount('a **bold** c');
    const { view } = editor;
    const original = view.state.doc;
    const start = posOf(editor, 'bold');
    select(editor, start, start + 4);
    toggleMark(strong(editor))(view.state, view.dispatch);
    expect(md(editor)).toBe('a bold c');

    undo(view.state, view.dispatch);
    expect(md(editor)).toBe('a **bold** c');
    expect(view.state.doc.eq(original)).toBe(true);

    redo(view.state, view.dispatch);
    expect(md(editor)).toBe('a bold c');
  });

  it('undoing "bold everything" keeps the part that was already bold', () => {
    const editor = mount('a **b** c');
    const { view } = editor;
    const original = view.state.doc;
    const start = posOf(editor, 'a ');
    select(editor, start, start + view.state.doc.child(0).content.size);
    toggleMark(strong(editor))(view.state, view.dispatch);
    expect(md(editor)).toBe('**a b c**');

    undo(view.state, view.dispatch);
    expect(md(editor)).toBe('a **b** c');
    expect(view.state.doc.eq(original)).toBe(true);

    redo(view.state, view.dispatch);
    expect(md(editor)).toBe('**a b c**');
  });

  it('undoing a bold across two paragraphs restores each paragraph', () => {
    const editor = mount('a **b** c\n\nd *e* f');
    const { view } = editor;
    const original = view.state.doc;
    select(editor, posOf(editor, 'a ', 0), posOf(editor, ' f', 2));
    toggleMark(strong(editor))(view.state, view.dispatch);
    expect(shape(view.state.doc)).not.toBe(shape(original));

    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(original)).toBe(true);
  });
});

describe('typing at a mark boundary', () => {
  it('does not extend a link when typing right after it', () => {
    const editor = mount('[go](http://x) end');
    select(editor, posOf(editor, 'go', 2));
    editor.view.dispatch(editor.view.state.tr.insertText('Z'));
    expect(md(editor)).toBe('[go](http://x)Z end');
  });

  it('does not extend a link that ends the paragraph', () => {
    const editor = mount('see [go](http://x)');
    select(editor, posOf(editor, 'go', 2));
    editor.view.dispatch(editor.view.state.tr.insertText('Z'));
    expect(md(editor)).toBe('see [go](http://x)Z');
  });

  it('still extends a link when typing inside it', () => {
    const editor = mount('[go](http://x) end');
    select(editor, posOf(editor, 'go', 1));
    editor.view.dispatch(editor.view.state.tr.insertText('Z'));
    expect(md(editor)).toBe('[gZo](http://x) end');
  });

  it('keeps the link between two differently styled parts of the same link', () => {
    const editor = mount('[go **on**](http://x) end');
    select(editor, posOf(editor, 'go ', 3));
    editor.view.dispatch(editor.view.state.tr.insertText('Z'));
    expect(editor.view.state.doc.textContent).toBe('go Zon end');
    const linked: string[] = [];
    editor.view.state.doc.descendants((node) => {
      if (node.isText && node.marks.some((m) => m.type.name === 'link')) linked.push(node.text ?? '');
      return true;
    });
    expect(linked.join('')).toBe('go Zon');
  });

  it('still extends bold when typing at its end', () => {
    const editor = mount('**bold** end');
    select(editor, posOf(editor, 'bold', 4));
    editor.view.dispatch(editor.view.state.tr.insertText('Z'));
    expect(md(editor)).toBe('**boldZ** end');
  });
});

describe('multi-block edits in nested structures', () => {
  it('typing across table cells keeps both cells and the text inside one of them', () => {
    const editor = mount('| h1 | h2 |\n| --- | --- |\n| ab | cd |\n\ntail');
    const { view } = editor;
    const original = view.state.doc;
    select(editor, posOf(editor, 'ab', 1), posOf(editor, 'cd', 1));
    view.dispatch(view.state.tr.insertText('X'));
    expectValid(view.state.doc);
    expect(shape(view.state.doc.child(0).child(1))).toBe(
      'table_row(table_cell(paragraph("aX")),table_cell(paragraph("d")))'
    );

    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(original)).toBe(true);
  });

  it('deleting into an item with a nested list keeps the nested list, and undo restores it', () => {
    const editor = mount('- ab\n- cd\n  - sub1\n  - sub2\n- ef');
    const { view } = editor;
    const original = view.state.doc;
    select(editor, posOf(editor, 'ab', 1), posOf(editor, 'cd', 1));
    view.dispatch(view.state.tr.deleteSelection());
    expectValid(view.state.doc);
    expect(md(editor)).toBe('- ad\n  - sub1\n  - sub2\n- ef');
    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(original)).toBe(true);

    select(editor, posOf(editor, 'cd', 1), posOf(editor, 'sub2', 1));
    view.dispatch(view.state.tr.deleteSelection());
    expectValid(view.state.doc);
    expect(md(editor)).toBe('- ab\n- cub2\n- ef');
    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(original)).toBe(true);
  });

  it('typing from a paragraph into a code block or out of a blockquote joins and undoes cleanly', () => {
    const editor = mount('ab\n\n```\ncd\n```\n\n> q1\n\nzz');
    const { view } = editor;
    const original = view.state.doc;
    select(editor, posOf(editor, 'ab', 1), posOf(editor, 'cd', 1));
    view.dispatch(view.state.tr.insertText('X'));
    expect(shape(view.state.doc)).toBe('doc(paragraph("aXd"),blockquote(paragraph("q1")),paragraph("zz"))');
    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(original)).toBe(true);

    select(editor, posOf(editor, 'q1', 1), posOf(editor, 'zz', 1));
    view.dispatch(view.state.tr.insertText('X'));
    expect(shape(view.state.doc)).toBe('doc(paragraph("ab"),code_block("cd"),blockquote(paragraph("qXz")))');
    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(original)).toBe(true);
  });

  it('undo after Enter over a selection across two list items restores the list', () => {
    const editor = mount('- abcdef\n- ghijkl\n\nafter text');
    const original = editor.view.state.doc;
    select(editor, posOf(editor, 'abcdef', 2), posOf(editor, 'ghijkl', 3));
    press(editor, 'Enter');
    undo(editor.view.state, editor.view.dispatch);
    expect(editor.view.state.doc.eq(original)).toBe(true);
  });
});
