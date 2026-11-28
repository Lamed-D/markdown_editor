/**
 * @fileoverview Floating table manipulation toolbar (+row above/below, -row, move row up/down,
 * +col before/after, -col, move col left/right, resize rows x cols, column alignment, delete)
 * anchored above the focused table, backed by our self-implemented table engine.
 */

import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  deleteColumn,
  deleteRow,
  deleteTable,
  EditorState,
  EditorView,
  moveColumnLeft,
  moveColumnRight,
  moveRowDown,
  moveRowUp,
  Plugin,
  PluginKey,
  resizeTableDimensions,
  setCellAttr,
  type Transaction
} from '../../../core/editor';

export const tableToolbarKey = new PluginKey('tableToolbar');

function findActiveTableDOM(view: EditorView): HTMLElement | null {
  const { $from } = view.state.selection;
  for (let d = $from.depth; d >= 1; d--) {
    if ($from.node(d).type.name === 'table') {
      const dom = view.nodeDOM($from.before(d));
      return dom instanceof HTMLElement ? dom : null;
    }
  }
  return null;
}

function getActiveTableShape(view: EditorView): { rows: number; cols: number } {
  const { $from } = view.state.selection;
  for (let d = $from.depth; d >= 1; d--) {
    const n = $from.node(d);
    if (n.type.name === 'table') {
      return { rows: n.childCount, cols: n.firstChild?.childCount ?? 1 };
    }
  }
  return { rows: 3, cols: 3 };
}

export function setColumnAlign(align: 'left' | 'center' | 'right' | null) {
  return (state: EditorState, dispatch?: (tr: Transaction) => void): boolean => {
    return setCellAttr('align', align)(state, dispatch);
  };
}

export function createTableToolbarPlugin(): Plugin {
  let toolbar: HTMLElement | null = null;

  function buildToolbar(view: EditorView): HTMLElement {
    const bar = document.createElement('div');
    bar.className = 'pm-table-toolbar';
    bar.style.display = 'none';

    const buttons: Array<{ label: string; title: string; run: (v: EditorView) => void }> = [
      { label: '↑행', title: '행 위로 이동', run: (v) => moveRowUp(v.state, v.dispatch) },
      { label: '↓행', title: '행 아래로 이동', run: (v) => moveRowDown(v.state, v.dispatch) },
      { label: '←열', title: '열 왼쪽으로 이동', run: (v) => moveColumnLeft(v.state, v.dispatch) },
      { label: '→열', title: '열 오른쪽으로 이동', run: (v) => moveColumnRight(v.state, v.dispatch) },
      { label: '+위행', title: '앞에 행 삽입', run: (v) => addRowBefore(v.state, v.dispatch) },
      { label: '+아래행', title: '뒤에 행 삽입', run: (v) => addRowAfter(v.state, v.dispatch) },
      { label: '-행', title: '행 삭제', run: (v) => deleteRow(v.state, v.dispatch) },
      { label: '+앞열', title: '앞에 열 삽입', run: (v) => addColumnBefore(v.state, v.dispatch) },
      { label: '+뒤열', title: '뒤에 열 삽입', run: (v) => addColumnAfter(v.state, v.dispatch) },
      { label: '-열', title: '열 삭제', run: (v) => deleteColumn(v.state, v.dispatch) },
      { label: '좌', title: '왼쪽 정렬', run: (v) => setColumnAlign('left')(v.state, v.dispatch) },
      { label: '중', title: '가운데 정렬', run: (v) => setColumnAlign('center')(v.state, v.dispatch) },
      { label: '우', title: '오른쪽 정렬', run: (v) => setColumnAlign('right')(v.state, v.dispatch) },
      { label: '표 삭제', title: '표 삭제', run: (v) => deleteTable(v.state, v.dispatch) }
    ];

    const resizeWrap = document.createElement('span');
    resizeWrap.className = 'pm-table-resize-inline';
    const rowsInput = document.createElement('input');
    rowsInput.type = 'number';
    rowsInput.min = '2';
    rowsInput.max = '50';
    rowsInput.className = 'pm-table-dim-input';
    rowsInput.title = '행 수';
    const sep = document.createElement('span');
    sep.textContent = '×';
    const colsInput = document.createElement('input');
    colsInput.type = 'number';
    colsInput.min = '1';
    colsInput.max = '20';
    colsInput.className = 'pm-table-dim-input';
    colsInput.title = '열 수';
    const applyResizeBtn = document.createElement('button');
    applyResizeBtn.type = 'button';
    applyResizeBtn.className = 'pm-table-toolbar-btn';
    applyResizeBtn.textContent = '크기';
    applyResizeBtn.title = '행×열 크기 적용';
    applyResizeBtn.addEventListener('mousedown', (e) => e.preventDefault());
    applyResizeBtn.addEventListener('click', () => {
      const r = Number(rowsInput.value) || 2;
      const c = Number(colsInput.value) || 1;
      resizeTableDimensions(r, c)(view.state, view.dispatch);
      view.focus();
    });
    resizeWrap.append(rowsInput, sep, colsInput, applyResizeBtn);
    bar.appendChild(resizeWrap);

    for (const def of buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pm-table-toolbar-btn';
      btn.textContent = def.label;
      btn.title = def.title;
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        def.run(view);
        view.focus();
      });
      bar.appendChild(btn);
    }

    (bar as HTMLElement & { _syncShape?: (r: number, c: number) => void })._syncShape = (r, c) => {
      if (document.activeElement !== rowsInput) rowsInput.value = String(r);
      if (document.activeElement !== colsInput) colsInput.value = String(c);
    };

    return bar;
  }

  return new Plugin({
    key: tableToolbarKey,
    view(editorView) {
      toolbar = buildToolbar(editorView);
      document.body.appendChild(toolbar);

      const updatePosition = (view: EditorView) => {
        if (!toolbar) return;
        const tableDom = findActiveTableDOM(view);
        if (!tableDom) {
          toolbar.style.display = 'none';
          return;
        }
        const shape = getActiveTableShape(view);
        (toolbar as HTMLElement & { _syncShape?: (r: number, c: number) => void })._syncShape?.(
          shape.rows,
          shape.cols
        );
        const rect = tableDom.getBoundingClientRect();
        toolbar.style.display = 'flex';
        toolbar.style.left = `${Math.max(8, rect.left + window.scrollX)}px`;
        toolbar.style.top = `${Math.max(8, rect.top + window.scrollY - 38)}px`;
      };

      updatePosition(editorView);

      return {
        update(view) {
          updatePosition(view);
        },
        destroy() {
          toolbar?.remove();
          toolbar = null;
        }
      };
    }
  });
}
