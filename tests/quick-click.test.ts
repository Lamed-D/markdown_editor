import { describe, expect, it } from 'vitest';
import { TextSelection } from '../src/core/editor';
import { createMarkdownEditor } from '../src/renderer/editor/createEditor';

describe('a quick click', () => {
  it('keeps the caret the browser placed when mouseup arrives before selectionchange', async () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const editor = createMarkdownEditor(mount, 'first paragraph\n\nsecond paragraph', { enableTableToolbar: false });
    const { view } = editor;
    view.focus();
    await new Promise((r) => setTimeout(r, 0));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 3)));

    // What the browser does for a click on "second": mousedown, caret moved in the DOM, and the
    // mouseup in the same task, before the selectionchange event is delivered.
    const target = mount.querySelectorAll('p')[1];
    target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 1 }));
    const text = target.firstChild as Text;
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    const range = document.createRange();
    range.setStart(text, 4);
    range.collapse(true);
    sel.addRange(range);
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));

    const secondStart = view.state.doc.child(0).nodeSize + 1;
    expect(view.state.selection.head).toBe(secondStart + 4);
    expect(window.getSelection()?.anchorNode?.textContent).toBe('second paragraph');

    editor.destroy();
    mount.remove();
  });
});
