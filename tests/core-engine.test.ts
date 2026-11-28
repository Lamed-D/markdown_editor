import { describe, expect, it } from 'vitest';
import {
  addColumnAfter,
  addRowAfter,
  deleteColumn,
  deleteRow,
  goToNextCell,
  redo,
  setCellAttr,
  TextSelection,
  undo
} from '../src/core/editor';
import { createMarkdownEditor } from '../src/renderer/editor/createEditor';
import { parseMarkdown } from '../src/renderer/editor/markdown/parser';
import { serializeMarkdown } from '../src/renderer/editor/markdown/serializer';

describe('Self-implemented editor core & Markdown engine', () => {
  it('supports undo and redo history with selection restoration', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);

    const editor = createMarkdownEditor(mount, '초기 문장', { enableTableToolbar: false });
    const { view } = editor;

    view.dispatch(view.state.tr.insertText(' 추가', 6));
    expect(editor.getMarkdown()).toContain('초기 문장 추가');

    expect(undo(view.state, (tr) => view.dispatch(tr))).toBe(true);
    expect(editor.getMarkdown().trim()).toBe('초기 문장');

    expect(redo(view.state, (tr) => view.dispatch(tr))).toBe(true);
    expect(editor.getMarkdown()).toContain('초기 문장 추가');

    editor.destroy();
    mount.remove();
  });

  it('supports table navigation (Tab), auto row append, column alignment, and row/col edits', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);

    const md = ['| A | B |', '| --- | --- |', '| 1 | 2 |'].join('\n');
    const editor = createMarkdownEditor(mount, md, { enableTableToolbar: false });
    const { view } = editor;

    // Place cursor inside first header cell ("A")
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 4)));
    expect(setCellAttr('align', 'center')(view.state, (tr) => view.dispatch(tr))).toBe(true);

    // Tab through A -> B -> 1 -> 2 -> auto-appends new row!
    for (let i = 0; i < 4; i++) {
      expect(goToNextCell(1)(view.state, (tr) => view.dispatch(tr))).toBe(true);
    }
    expect(view.state.doc.firstChild?.childCount).toBe(3);

    expect(addColumnAfter(view.state, (tr) => view.dispatch(tr))).toBe(true);
    expect(view.state.doc.firstChild?.child(0).childCount).toBe(3);

    expect(deleteColumn(view.state, (tr) => view.dispatch(tr))).toBe(true);
    expect(view.state.doc.firstChild?.child(0).childCount).toBe(2);

    expect(addRowAfter(view.state, (tr) => view.dispatch(tr))).toBe(true);
    expect(view.state.doc.firstChild?.childCount).toBe(4);

    expect(deleteRow(view.state, (tr) => view.dispatch(tr))).toBe(true);
    expect(view.state.doc.firstChild?.childCount).toBe(3);

    const out = editor.getMarkdown();
    expect(out).toContain(':---:');

    editor.destroy();
    mount.remove();
  });

  it('parses Setext headings, escaped table pipes, and preserves marks on minimal-diff DOM IME commit', () => {
    const md = [
      '큰 제목',
      '===',
      '',
      '부제목',
      '---',
      '',
      '| 식 | 설명 |',
      '| :--- | :--- |',
      '| `a \\| b` | 파이프 \\| 이스케이프 |'
    ].join('\n');

    const doc = parseMarkdown(md);
    expect(doc.child(0).type.name).toBe('heading');
    expect(doc.child(0).attrs.level).toBe(1);
    expect(doc.child(1).type.name).toBe('heading');
    expect(doc.child(1).attrs.level).toBe(2);
    expect(doc.child(2).type.name).toBe('table');

    const out = serializeMarkdown(doc);
    expect(out).toContain('# 큰 제목');
    expect(out).toContain('## 부제목');
    expect(out).toContain('파이프 \\| 이스케이프');

    // Minimal-diff DOM IME commit inside **한글**
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const editor = createMarkdownEditor(mount, '앞 **한글** 뒤', { enableTableToolbar: false });
    const { view } = editor;

    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 4)));
    view.dom.dispatchEvent(new CompositionEvent('compositionstart', { data: '' }));

    // Simulate Chromium mutating the DOM text node inside <strong> during Hangul composition
    const strongEl = mount.querySelector('strong');
    expect(strongEl?.firstChild).not.toBeNull();
    strongEl!.firstChild!.textContent = '한가나다글';

    view.dom.dispatchEvent(new CompositionEvent('compositionend', { data: '가나다' }));
    expect(editor.getMarkdown()).toContain('**한가나다글**');

    editor.destroy();
    mount.remove();
  });
});
