import { describe, expect, it } from 'vitest';
import { TextSelection } from '../src/core/editor';
import { createMarkdownEditor } from '../src/renderer/editor/createEditor';

function mountContainer(): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
}

/** Markers only show while the editor has focus (the focus change is applied on the next tick). */
async function focusEditor(view: { focus: () => void }): Promise<void> {
  view.focus();
  await new Promise((r) => setTimeout(r, 0));
}

describe('markerRevealPlugin', () => {
  it('hides inline mark markers when cursor is outside and reveals them when cursor enters', async () => {
    const mount = mountContainer();
    const editor = createMarkdownEditor(mount, 'hello **bold** world', { enableTableToolbar: false });
    const { view } = editor;
    await focusEditor(view);

    // Move cursor to offset 2 inside "hello" (outside **bold**)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)));
    expect(mount.querySelectorAll('.pm-md-meta').length).toBe(0);

    // Move cursor inside "bold" ("hello " is 6 chars -> pos 1 + 6 + 2 = 9)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 9)));
    const metas = Array.from(mount.querySelectorAll('.pm-md-meta')).map((el) => el.textContent);
    expect(metas).toEqual(['**', '**']);
    expect(mount.querySelector('.pm-md-expand')).not.toBeNull();

    // Move cursor outside again (" world")
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 14)));
    expect(mount.querySelectorAll('.pm-md-meta').length).toBe(0);

    editor.destroy();
    mount.remove();
  });

  it('reveals heading # prefix and .pm-md-focus only when focused, and downgrades heading on Backspace at offset 0', async () => {
    const mount = mountContainer();
    const editor = createMarkdownEditor(mount, '## 제목\n\n본문', { enableTableToolbar: false });
    const { view } = editor;
    await focusEditor(view);

    // Put cursor in second block ("본문")
    const secondBlockStart = view.state.doc.child(0).nodeSize + 1;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, secondBlockStart + 1)));
    const headingEl = mount.querySelector('h2');
    expect(headingEl?.classList.contains('pm-md-focus')).toBe(false);
    expect(mount.querySelector('.pm-md-blockmeta')).toBeNull();

    // Put cursor at start of heading (pos 1)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    expect(mount.querySelector('h2')?.classList.contains('pm-md-focus')).toBe(true);
    expect(mount.querySelector('.pm-md-blockmeta')?.textContent).toBe('## ');

    // Simulate Backspace at offset 0 via handleKeyDown
    const event = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
    view.dom.dispatchEvent(event);
    expect(view.state.doc.firstChild?.type.name).toBe('paragraph');
    expect(view.state.doc.firstChild?.textContent).toBe('제목');

    editor.destroy();
    mount.remove();
  });

  it('reveals link brackets and url marker when cursor is inside link', async () => {
    const mount = mountContainer();
    const editor = createMarkdownEditor(mount, 'visit [Docs](https://example.com) now', { enableTableToolbar: false });
    const { view } = editor;
    await focusEditor(view);

    // Cursor inside "Docs"
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 9)));
    const metas = Array.from(mount.querySelectorAll('.pm-md-meta')).map((el) => el.textContent);
    expect(metas).toEqual(['[', '](https://example.com)']);

    editor.destroy();
    mount.remove();
  });

  it('shows no markers or heading hint while the editor is not focused (e.g. right after opening)', async () => {
    const mount = mountContainer();
    const editor = createMarkdownEditor(mount, '# 제목 **굵게**\n\n본문', { enableTableToolbar: false });
    const { view } = editor;
    // The caret sits at the start of the heading, but nobody has focused the editor yet.
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 6)));
    expect(mount.querySelector('.pm-md-blockmeta')).toBeNull();
    expect(mount.querySelector('h1')?.classList.contains('pm-md-focus')).toBe(false);
    expect(mount.querySelectorAll('.pm-md-meta').length).toBe(0);

    // Focusing shows them; losing focus hides them again.
    await focusEditor(view);
    expect(mount.querySelector('.pm-md-blockmeta')?.textContent).toBe('# ');
    (document.activeElement as HTMLElement | null)?.blur();
    await new Promise((r) => setTimeout(r, 0));
    expect(mount.querySelector('.pm-md-blockmeta')).toBeNull();

    editor.destroy();
    mount.remove();
  });
});
