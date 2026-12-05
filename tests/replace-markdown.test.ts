/**
 * @fileoverview Restoring a saved version replaces the document as one undoable edit, and a save
 * right after the restore writes the version exactly as it was stored.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { undo } from '../src/core/editor';
import { createMarkdownEditor, type MarkdownEditorController } from '../src/renderer/editor/createEditor';

const editors: MarkdownEditorController[] = [];
const make = (md: string) => {
  const mount = document.createElement('div');
  document.body.appendChild(mount);
  const ed = createMarkdownEditor(mount, md, { enableTableToolbar: false });
  editors.push(ed);
  return ed;
};
afterEach(() => {
  editors.splice(0).forEach((e) => e.destroy());
  document.body.replaceChildren();
});

describe('replaceMarkdown', () => {
  it('keeps the restored text byte for byte', () => {
    const ed = make('# Now\n\ncurrent text\n');
    const old = '# Old   title\n\n* star bullet\n* two\n\n[ref]: https://example.com\n\nline one\nline two';
    ed.replaceMarkdown(old);
    expect(ed.getMarkdown()).toBe(old);
  });

  it('is one undoable step back to the previous text', () => {
    const current = '# Now\n\ncurrent text\n';
    const ed = make(current);
    ed.replaceMarkdown('# Old\n\nold text\n');
    expect(ed.view.state.doc.textContent).toContain('old text');
    undo(ed.view.state, ed.view.dispatch);
    expect(ed.view.state.doc.textContent).toContain('current text');
    expect(ed.getMarkdown()).toBe(current);
  });
});
