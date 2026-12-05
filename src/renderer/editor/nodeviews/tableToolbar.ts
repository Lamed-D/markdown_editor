/**
 * @fileoverview Floating table manipulation toolbar (+row above/below, -row, move row up/down,
 * +col before/after, -col, move col left/right, resize rows x cols, column alignment, delete)
 * anchored above the focused table, backed by our self-implemented table engine.
 */

import { t } from '../../../shared/i18n';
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

/** The part of the window the editor's nearest scrolling ancestor shows (the window when there is none). */
function visibleBounds(el: HTMLElement): { top: number; bottom: number; right: number } {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll') {
      const r = node.getBoundingClientRect();
      return {
        top: Math.max(0, r.top),
        bottom: Math.min(window.innerHeight, r.bottom),
        // clientWidth leaves out the vertical scrollbar.
        right: Math.min(window.innerWidth, r.left + node.clientWidth)
      };
    }
  }
  return { top: 0, bottom: window.innerHeight, right: window.innerWidth };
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

export function createTableToolbarPlugin(onEditSource?: (view: EditorView) => void): Plugin {
  let toolbar: HTMLElement | null = null;

  function buildToolbar(view: EditorView): HTMLElement {
    const bar = document.createElement('div');
    bar.className = 'pm-table-toolbar';
    bar.style.display = 'none';

    const buttons: Array<{ label: string; title: string; run: (v: EditorView) => void; keepFocus?: boolean }> = [
      { label: t('table.btn.moveRowUp'), title: t('table.moveRowUp'), run: (v) => moveRowUp(v.state, v.dispatch) },
      {
        label: t('table.btn.moveRowDown'),
        title: t('table.moveRowDown'),
        run: (v) => moveRowDown(v.state, v.dispatch)
      },
      {
        label: t('table.btn.moveColLeft'),
        title: t('table.moveColLeft'),
        run: (v) => moveColumnLeft(v.state, v.dispatch)
      },
      {
        label: t('table.btn.moveColRight'),
        title: t('table.moveColRight'),
        run: (v) => moveColumnRight(v.state, v.dispatch)
      },
      {
        label: t('table.btn.addRowBefore'),
        title: t('table.addRowBefore'),
        run: (v) => addRowBefore(v.state, v.dispatch)
      },
      {
        label: t('table.btn.addRowAfter'),
        title: t('table.addRowAfter'),
        run: (v) => addRowAfter(v.state, v.dispatch)
      },
      { label: t('table.btn.deleteRow'), title: t('table.deleteRow'), run: (v) => deleteRow(v.state, v.dispatch) },
      {
        label: t('table.btn.addColBefore'),
        title: t('table.addColBefore'),
        run: (v) => addColumnBefore(v.state, v.dispatch)
      },
      {
        label: t('table.btn.addColAfter'),
        title: t('table.addColAfter'),
        run: (v) => addColumnAfter(v.state, v.dispatch)
      },
      { label: t('table.btn.deleteCol'), title: t('table.deleteCol'), run: (v) => deleteColumn(v.state, v.dispatch) },
      {
        label: t('table.btn.alignLeft'),
        title: t('table.alignLeft'),
        run: (v) => setColumnAlign('left')(v.state, v.dispatch)
      },
      {
        label: t('table.btn.alignCenter'),
        title: t('table.alignCenter'),
        run: (v) => setColumnAlign('center')(v.state, v.dispatch)
      },
      {
        label: t('table.btn.alignRight'),
        title: t('table.alignRight'),
        run: (v) => setColumnAlign('right')(v.state, v.dispatch)
      },
      ...(onEditSource
        ? [{ label: t('table.editSource'), title: t('table.editSourceTip'), run: onEditSource, keepFocus: true }]
        : []),
      { label: t('table.btn.deleteTable'), title: t('table.deleteTable'), run: (v) => deleteTable(v.state, v.dispatch) }
    ];

    const resizeWrap = document.createElement('span');
    resizeWrap.className = 'pm-table-resize-inline';
    const rowsInput = document.createElement('input');
    rowsInput.type = 'number';
    rowsInput.min = '2';
    rowsInput.max = '50';
    rowsInput.className = 'pm-table-dim-input';
    rowsInput.title = t('table.rows');
    const sep = document.createElement('span');
    sep.textContent = '×';
    const colsInput = document.createElement('input');
    colsInput.type = 'number';
    colsInput.min = '1';
    colsInput.max = '20';
    colsInput.className = 'pm-table-dim-input';
    colsInput.title = t('table.cols');
    const applyResizeBtn = document.createElement('button');
    applyResizeBtn.type = 'button';
    applyResizeBtn.className = 'pm-table-toolbar-btn';
    applyResizeBtn.textContent = t('table.resize');
    applyResizeBtn.title = t('table.resizeTitle');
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
        if (!def.keepFocus) view.focus();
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

      let currentView = editorView;

      const updatePosition = (view: EditorView) => {
        if (!toolbar) return;
        const tableDom = findActiveTableDOM(view);
        if (!tableDom) {
          toolbar.style.display = 'none';
          return;
        }
        const shape = getActiveTableShape(view);
        (toolbar as HTMLElement & { _syncShape?: (r: number, c: number) => void })._syncShape?.(shape.rows, shape.cols);
        const bounds = visibleBounds(view.dom);
        const rect = tableDom.getBoundingClientRect();
        // The table scrolled out of the editor's visible area: nothing to point at.
        if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
          toolbar.style.display = 'none';
          return;
        }
        toolbar.style.display = 'flex';
        // Measured after display so wrapping onto several lines is taken into account.
        const { width, height } = toolbar.getBoundingClientRect();
        const gap = 6;
        let top = rect.top - height - gap;
        if (top < bounds.top + 4) {
          // No room above the table: below it, else pinned to the top edge of the visible area.
          const below = rect.bottom + gap;
          top = below + height <= bounds.bottom - 4 ? below : bounds.top + 4;
        }
        const maxLeft = Math.max(8, bounds.right - width - 8);
        const left = Math.min(Math.max(8, rect.left), maxLeft);
        toolbar.style.left = `${Math.round(left)}px`;
        toolbar.style.top = `${Math.round(top)}px`;
      };

      // Scrolling (of whichever container holds the editor) and resizing move the table on screen.
      let frame = 0;
      const schedule = () => {
        if (frame) return;
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          if (!currentView.isDestroyed) updatePosition(currentView);
        });
      };
      document.addEventListener('scroll', schedule, true);
      window.addEventListener('resize', schedule);

      updatePosition(editorView);

      return {
        update(view) {
          currentView = view;
          updatePosition(view);
        },
        destroy() {
          document.removeEventListener('scroll', schedule, true);
          window.removeEventListener('resize', schedule);
          if (frame) window.cancelAnimationFrame(frame);
          toolbar?.remove();
          toolbar = null;
        }
      };
    }
  });
}
