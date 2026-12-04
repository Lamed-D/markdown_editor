/**
 * @fileoverview Rendering cost on a large document. The assertions are structural (how much
 * DOM a keystroke or caret move replaces), so they do not depend on machine speed; set
 * `PERF_OUT=<file>` to also write wall-clock timings for a before/after comparison.
 */

import { writeFileSync } from 'fs';
import { afterEach, describe, expect, it } from 'vitest';
import { TextSelection } from '../src/core/editor';
import { createMarkdownEditor, type MarkdownEditorController } from '../src/renderer/editor/createEditor';

const PARAGRAPHS = 1500;

function largeDocument(): string {
  const parts: string[] = [];
  for (let i = 0; i < PARAGRAPHS; i++) {
    if (i % 100 === 50) parts.push('```js\nconst n = ' + i + ';\n```');
    else if (i % 40 === 0) parts.push(`## Section ${i}`);
    else parts.push(`Paragraph ${i} with some **bold** text, a [link](https://example.com/${i}) and \`code\`.`);
  }
  return parts.join('\n\n');
}

let mount: HTMLElement | null = null;
let editor: MarkdownEditorController | null = null;

function open(markdown: string): MarkdownEditorController {
  mount = document.createElement('div');
  document.body.appendChild(mount);
  editor = createMarkdownEditor(mount, markdown, { enableTableToolbar: false });
  return editor;
}

afterEach(() => {
  editor?.destroy();
  mount?.remove();
  editor = null;
  mount = null;
});

/** Start position of the top-level block at `index`. */
function blockStart(ed: MarkdownEditorController, index: number): number {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += ed.view.state.doc.child(i).nodeSize;
  return pos;
}

function timed(run: () => void): number {
  const start = performance.now();
  run();
  return performance.now() - start;
}

describe('rendering a large document', () => {
  it('keeps the DOM of untouched blocks when one paragraph is edited', () => {
    const ed = open(largeDocument());
    const { view } = ed;
    const before = Array.from(view.dom.children);
    expect(before.length).toBe(PARAGRAPHS);

    const target = 701;
    const pos = blockStart(ed, target) + 1;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
    view.dispatch(view.state.tr.insertText('X', pos));

    const after = Array.from(view.dom.children);
    expect(after.length).toBe(PARAGRAPHS);
    const replaced = after.filter((el, i) => el !== before[i]).length;
    // The edited paragraph (and at most its neighbours, for caret decorations) is rebuilt
    expect(replaced).toBeGreaterThan(0);
    expect(replaced).toBeLessThanOrEqual(3);
    expect(view.dom.children[target].textContent).toContain('XParagraph');
    expect(ed.getMarkdown()).toContain(`XParagraph ${target} with`);
  });

  it('maps positions correctly in blocks that were kept', () => {
    const ed = open(largeDocument());
    const { view } = ed;
    const editAt = blockStart(ed, 10) + 1;
    view.dispatch(view.state.tr.insertText('abc', editAt));

    // A block far below the edit shifted by three positions but kept its DOM
    const probeIndex = 1201;
    const probeStart = blockStart(ed, probeIndex) + 1;
    const dom = view.domAtPos(probeStart + 4);
    expect(view.dom.children[probeIndex].contains(dom.node)).toBe(true);
    expect(view.posAtDOM(dom.node, dom.offset)).toBe(probeStart + 4);
    expect(view.state.doc.textBetween(probeStart, probeStart + 9)).toBe('Paragraph');
  });

  it('does not rebuild anything when only the caret moves inside plain text', () => {
    const ed = open(largeDocument());
    const { view } = ed;
    const pos = blockStart(ed, 300) + 3;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
    const before = Array.from(view.dom.children);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 1)));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 2)));
    const after = Array.from(view.dom.children);
    expect(after.filter((el, i) => el !== before[i]).length).toBe(0);
  });

  it('repairs a kept block whose DOM was changed behind the editor', () => {
    const ed = open('first paragraph\n\nsecond paragraph\n\nthird paragraph');
    const { view } = ed;
    // Something other than the editor rewrites the second block (browser quirk, extension...)
    view.dom.children[1].textContent = 'tampered';
    view.dispatch(view.state.tr.insertText('!', 1));
    expect(view.dom.children[1].textContent).toBe('second paragraph');
    expect(view.dom.children[0].textContent).toBe('!first paragraph');
  });

  it('renders the same node object placed twice as two separate elements', () => {
    const ed = open('same\n\nother');
    const { view } = ed;
    const first = view.state.doc.child(0);
    const end = view.state.doc.content.size;
    view.dispatch(view.state.tr.insert(end, first));
    view.dispatch(view.state.tr.insertText('!', view.state.doc.content.size - 1));
    const texts = Array.from(view.dom.children).map((el) => el.textContent);
    expect(texts).toEqual(['same', 'other', 'same!']);
    expect(new Set(Array.from(view.dom.children)).size).toBe(3);
  });

  it('reports timings when PERF_OUT is set', () => {
    const out = process.env.PERF_OUT;
    if (!out) return;
    const ed = open(largeDocument());
    const { view } = ed;
    const pos = blockStart(ed, 700) + 5;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
    const caret = timed(() => {
      for (let i = 0; i < 20; i++) {
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + (i % 2))));
      }
    });
    const typing = timed(() => {
      for (let i = 0; i < 20; i++) view.dispatch(view.state.tr.insertText('x', pos));
    });
    writeFileSync(
      out,
      `blocks=${PARAGRAPHS} caretMove=${(caret / 20).toFixed(2)}ms/op typing=${(typing / 20).toFixed(2)}ms/op\n`,
      { flag: 'a' }
    );
  });
});
