import { describe, expect, it } from 'vitest';
import { clipboardPayload, INTERNAL_CLIPBOARD_MIME, TextSelection, tripleClickRange } from '../src/core/editor';
import { createMarkdownEditor } from '../src/renderer/editor/createEditor';
import { parseMarkdown } from '../src/renderer/editor/markdown/parser';
import { serializeMarkdown } from '../src/renderer/editor/markdown/serializer';
import type { DocNode } from '../src/core/editor';

/** Document range of the first occurrence of `needle` in a text node. */
function find(doc: DocNode, needle: string): { from: number; to: number } {
  let hit: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (hit) return false;
    const i = node.isText ? (node.text ?? '').indexOf(needle) : -1;
    if (i >= 0) hit = { from: pos + i, to: pos + i + needle.length };
    return true;
  });
  if (!hit) throw new Error(`not found: ${needle}`);
  return hit;
}

function copy(doc: DocNode, needle: string) {
  const { from, to } = find(doc, needle);
  return clipboardPayload(doc, from, to, serializeMarkdown);
}

class FakeClipboard {
  data = new Map<string, string>();
  setData(type: string, value: string) {
    this.data.set(type, value);
  }
  getData(type: string) {
    return this.data.get(type) ?? '';
  }
}

function clipboardEvent(type: string, clipboard: FakeClipboard): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: clipboard });
  return e;
}

describe('copy puts the visible text on the clipboard', () => {
  const doc = parseMarkdown('1. `python pattern.py offset 316A4130`\n2. run **bold** text\n');

  it('drops the list marker and backticks for a word inside inline code', () => {
    expect(copy(doc, '316A4130')).toEqual({ text: '316A4130', markdown: '`316A4130`' });
    expect(copy(doc, 'pattern')?.text).toBe('pattern');
  });

  it('copies a whole list line as its text', () => {
    expect(copy(doc, 'python pattern.py offset 316A4130')?.text).toBe('python pattern.py offset 316A4130');
  });

  it('keeps formatting in the editor-only Markdown', () => {
    expect(copy(doc, 'bold')).toEqual({ text: 'bold', markdown: '**bold**' });
    const runFrom = find(doc, 'run').from;
    const textTo = find(doc, ' text').to;
    expect(clipboardPayload(doc, runFrom, textTo, serializeMarkdown)).toEqual({
      text: 'run bold text',
      markdown: 'run **bold** text'
    });
  });

  it('copies code block text without fences', () => {
    const d = parseMarkdown('```js\nconst a = 1;\n```\n');
    expect(copy(d, 'const a')?.text).toBe('const a');
  });

  it('keeps Markdown when the selection spans blocks', () => {
    const d = parseMarkdown('# Title\n\nbody text\n');
    const from = find(d, 'Title').from;
    const to = find(d, 'body').to;
    const p = clipboardPayload(d, from, to, serializeMarkdown);
    expect(p?.text).toContain('# Title');
    expect(p?.text).toContain('body');
  });
});

describe('triple click range', () => {
  const doc = parseMarkdown('1. `python pattern.py offset 316A4130` and more\n2. second\n');

  it('selects only the inline code around the click', () => {
    const code = find(doc, 'python pattern.py offset 316A4130');
    expect(tripleClickRange(doc, find(doc, 'offset').from)).toEqual(code);
  });

  it('selects the block text, not the next item, outside inline code', () => {
    const hit = find(doc, 'and more');
    const range = tripleClickRange(doc, hit.from + 2);
    expect(range).not.toBeNull();
    expect(doc.textBetween(range!.from, range!.to)).toBe('python pattern.py offset 316A4130 and more');
  });
});

describe('copy, cut and paste events', () => {
  it('copies plain text and pastes back with formatting inside the editor', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const editor = createMarkdownEditor(mount, '1. `316A4130` id\n\nnext\n', { enableTableToolbar: false });
    const { view } = editor;

    const word = find(view.state.doc, '316A4130');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, word.from, word.to)));
    const clip = new FakeClipboard();
    view.dom.dispatchEvent(clipboardEvent('copy', clip));
    expect(clip.getData('text/plain')).toBe('316A4130');
    expect(clip.getData(INTERNAL_CLIPBOARD_MIME)).toBe('`316A4130`');

    const end = find(view.state.doc, 'next').to;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
    view.dom.dispatchEvent(clipboardEvent('paste', clip));
    expect(editor.getMarkdown()).toContain('next`316A4130`');

    editor.destroy();
    mount.remove();
  });

  it('cut copies the text and removes the selection', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const editor = createMarkdownEditor(mount, '- keep `drop` keep\n', { enableTableToolbar: false });
    const { view } = editor;

    const word = find(view.state.doc, 'drop');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, word.from, word.to)));
    const clip = new FakeClipboard();
    view.dom.dispatchEvent(clipboardEvent('cut', clip));
    expect(clip.getData('text/plain')).toBe('drop');
    expect(editor.getMarkdown()).not.toContain('drop');

    editor.destroy();
    mount.remove();
  });
});

/** Editor with `markdown`, plus helpers to select text and to copy and paste through events. */
function setup(markdown: string) {
  const mount = document.createElement('div');
  document.body.appendChild(mount);
  const editor = createMarkdownEditor(mount, markdown, { enableTableToolbar: false });
  const { view } = editor;
  const select = (from: number, to = from) =>
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
  const copyRange = (from: number, to: number) => {
    select(from, to);
    const clip = new FakeClipboard();
    view.dom.dispatchEvent(clipboardEvent('copy', clip));
    return clip;
  };
  const pasteAt = (pos: number, clip: FakeClipboard) => {
    select(pos);
    view.dom.dispatchEvent(clipboardEvent('paste', clip));
  };
  const done = () => {
    editor.destroy();
    mount.remove();
  };
  return { editor, view, select, copyRange, pasteAt, done };
}

describe('pasting what was copied in the editor', () => {
  it('keeps the spaces at the edges of the copied text', () => {
    const t = setup('hello world\n\nfoo\n');
    const world = find(t.view.state.doc, ' world');
    const clip = t.copyRange(world.from, world.to);
    expect(clip.getData('text/plain')).toBe(' world');
    t.pasteAt(find(t.view.state.doc, 'foo').to, clip);
    expect(t.editor.getMarkdown()).toContain('foo world');
    t.done();
  });

  it('keeps edge spaces around formatted text', () => {
    const t = setup('say **bold** now\n\nend\n');
    const from = find(t.view.state.doc, 'say').to;
    const to = find(t.view.state.doc, ' now').from + 1;
    const clip = t.copyRange(from, to);
    expect(clip.getData('text/plain')).toBe(' bold ');
    t.pasteAt(find(t.view.state.doc, 'end').to, clip);
    expect(t.editor.getMarkdown()).toContain('end **bold** ');
    t.done();
  });

  it('lets unformatted text take the inline code it is pasted into', () => {
    const t = setup('plain word\n\n`code here`\n');
    const word = find(t.view.state.doc, 'word');
    const clip = t.copyRange(word.from, word.to);
    t.pasteAt(find(t.view.state.doc, 'code').to, clip);
    expect(t.editor.getMarkdown()).toContain('`codeword here`');
    t.done();
  });

  it('pastes several paragraphs at the caret, not after the paragraph', () => {
    const t = setup('one\n\ntwo\n\nhello world\n');
    const clip = t.copyRange(find(t.view.state.doc, 'one').from, find(t.view.state.doc, 'two').to);
    t.pasteAt(find(t.view.state.doc, 'hello').to, clip);
    expect(t.editor.getMarkdown().trim()).toBe('one\n\ntwo\n\nhelloone\n\ntwo world');
    // The caret sits right after the pasted text.
    t.view.dispatch(t.view.state.tr.insertText('|'));
    expect(t.editor.getMarkdown()).toContain('two| world');
    t.done();
  });

  it('pastes a list in the middle of a paragraph between its two halves', () => {
    const t = setup('- a\n- b\n\nhello world\n');
    const clip = t.copyRange(find(t.view.state.doc, 'a').from, find(t.view.state.doc, 'b').to);
    t.pasteAt(find(t.view.state.doc, 'hello').to, clip);
    expect(t.editor.getMarkdown().trim()).toBe('- a\n- b\n\nhello\n\n- a\n- b\n\n world');
    t.done();
  });
});

describe('selection direction', () => {
  it('keeps a right-to-left selection right-to-left in the DOM', () => {
    const t = setup('alpha `code` omega\n');
    t.view.focus();
    const from = find(t.view.state.doc, 'alpha').from + 2;
    const to = find(t.view.state.doc, 'omega').from + 2;
    t.select(to, from);
    const sel = window.getSelection()!;
    const anchor = t.view.posAtDOM(sel.anchorNode!, sel.anchorOffset);
    const head = t.view.posAtDOM(sel.focusNode!, sel.focusOffset);
    expect([anchor, head]).toEqual([to, from]);
    t.done();
  });
});

describe('markers while the mouse is selecting', () => {
  it('does not redraw the block until the button is released', async () => {
    const t = setup('alpha `code` omega\n');
    t.view.focus();
    // Markers only show once the plugin has seen the focus (it waits one tick).
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(document.activeElement).toBe(t.view.dom);
    t.select(find(t.view.state.doc, 'alpha').from);
    const metaCount = () => t.view.dom.querySelectorAll('.pm-md-meta').length;
    const before = metaCount();

    t.view.dom.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, buttons: 1 }));
    const codeEl = t.view.dom.querySelector('code')!;
    t.select(find(t.view.state.doc, 'alpha').from, find(t.view.state.doc, 'code').from + 2);
    expect(metaCount()).toBe(before);
    expect(t.view.dom.querySelector('code')).toBe(codeEl);

    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    expect(metaCount()).toBe(before + 2);
    t.done();
  });
});
