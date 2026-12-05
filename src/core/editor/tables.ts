/**
 * @fileoverview Self-implemented GFM Table schema generator, cell navigation,
 * row/column mutation commands, and alignment/resizing plugins (replaces `prosemirror-tables`).
 */

import { Attrs, DocNode, Fragment, NodeSpec } from './model';
import { TextSelection } from './selection';
import { EditorState, Plugin } from './state';
import { Transaction } from './transaction';

export interface TableNodesOptions {
  tableGroup?: string;
  cellContent: string;
  cellAttributes?: Record<
    string,
    {
      default?: unknown;
      getFromDOM?: (dom: HTMLElement) => unknown;
      setDOMAttr?: (value: unknown, attrs: Record<string, unknown>) => void;
    }
  >;
}

/**
 * Generates schema {@link NodeSpec}s for `table`, `table_row`, `table_cell`, and `table_header`.
 */
export function tableNodes(options: TableNodesOptions): Record<string, NodeSpec> {
  const cellAttrs: Record<string, { default?: unknown }> = {
    colspan: { default: 1 },
    rowspan: { default: 1 },
    colwidth: { default: null }
  };

  if (options.cellAttributes) {
    for (const [k, def] of Object.entries(options.cellAttributes)) {
      cellAttrs[k] = { default: def.default ?? null };
    }
  }

  const buildCellAttrs = (node: DocNode): Record<string, unknown> => {
    const domAttrs: Record<string, unknown> = {};
    if (options.cellAttributes) {
      for (const [k, def] of Object.entries(options.cellAttributes)) {
        if (def.setDOMAttr) {
          def.setDOMAttr(node.attrs[k], domAttrs);
        }
      }
    }
    const cw = node.attrs.colwidth as number[] | null | undefined;
    if (Array.isArray(cw) && typeof cw[0] === 'number' && cw[0] > 0) {
      const w = Math.round(cw[0]);
      domAttrs.style = `${domAttrs.style ? `${String(domAttrs.style)};` : ''}width:${w}px;min-width:${w}px`;
    }
    return domAttrs;
  };

  const readCellAttrs = (dom: HTMLElement): Attrs => {
    const out: Attrs = {};
    if (options.cellAttributes) {
      for (const [k, def] of Object.entries(options.cellAttributes)) {
        if (def.getFromDOM) out[k] = def.getFromDOM(dom);
      }
    }
    const wMatch = /^(\d+(?:\.\d+)?)px$/i.exec(dom.style?.width ?? '');
    if (wMatch) {
      out.colwidth = [Math.round(Number(wMatch[1]))];
    }
    return out;
  };

  return {
    table: {
      content: 'table_row+',
      // `pretty`: serialize with padded, aligned columns ("표 소스 정렬")
      attrs: { pretty: { default: false } },
      group: options.tableGroup,
      tableRole: 'table',
      isolating: true,
      parseDOM: [{ tag: 'table' }],
      toDOM() {
        return ['table', { class: 'pm-table' }, ['tbody', 0]];
      }
    },
    table_row: {
      content: '(table_cell | table_header)+',
      tableRole: 'row',
      parseDOM: [{ tag: 'tr' }],
      toDOM() {
        return ['tr', 0];
      }
    },
    table_cell: {
      content: options.cellContent,
      attrs: cellAttrs,
      tableRole: 'cell',
      isolating: true,
      parseDOM: [{ tag: 'td', getAttrs: (d) => readCellAttrs(d as HTMLElement) }],
      toDOM(node) {
        return ['td', buildCellAttrs(node), 0];
      }
    },
    table_header: {
      content: options.cellContent,
      attrs: cellAttrs,
      tableRole: 'header_cell',
      isolating: true,
      parseDOM: [{ tag: 'th', getAttrs: (d) => readCellAttrs(d as HTMLElement) }],
      toDOM(node) {
        return ['th', buildCellAttrs(node), 0];
      }
    }
  };
}

interface TableContext {
  table: DocNode;
  tablePos: number;
  rowIndex: number;
  colIndex: number;
}

function findTableContext(state: EditorState): TableContext | null {
  const { $from } = state.selection;
  let tableDepth = -1;
  let rowDepth = -1;
  let cellDepth = -1;

  for (let d = $from.depth; d >= 1; d--) {
    const name = $from.node(d).type.name;
    if ((name === 'table_cell' || name === 'table_header') && cellDepth < 0) {
      cellDepth = d;
    } else if (name === 'table_row' && rowDepth < 0) {
      rowDepth = d;
    } else if (name === 'table') {
      tableDepth = d;
      break;
    }
  }
  if (tableDepth < 0 || rowDepth < 0 || cellDepth < 0) return null;

  return {
    table: $from.node(tableDepth),
    tablePos: $from.before(tableDepth),
    rowIndex: $from.index(tableDepth),
    colIndex: $from.index(rowDepth)
  };
}

function getCellTextPos(table: DocNode, tablePos: number, rowIdx: number, colIdx: number): number {
  let pos = tablePos + 1;
  for (let r = 0; r < table.childCount; r++) {
    const row = table.child(r);
    if (r === rowIdx) {
      let cellPos = pos + 1;
      for (let c = 0; c < row.childCount; c++) {
        if (c === colIdx) return cellPos + 2; // inside paragraph inside cell
        cellPos += row.child(c).nodeSize;
      }
    }
    pos += row.nodeSize;
  }
  return tablePos + 3;
}

function makeEmptyCell(state: EditorState, isHeader: boolean, align: unknown = null): DocNode {
  const cellType = isHeader ? state.schema.nodes.table_header : state.schema.nodes.table_cell;
  return cellType.create({ align }, state.schema.nodes.paragraph.create());
}

/**
 * Moves focus to the next (`1`) or previous (`-1`) cell; appends a row if tabbing past the last cell.
 */
export function goToNextCell(dir: 1 | -1) {
  return (state: EditorState, dispatch?: (tr: Transaction) => void): boolean => {
    const ctx = findTableContext(state);
    if (!ctx) return false;
    const { table, tablePos, rowIndex, colIndex } = ctx;
    const rows = table.childCount;
    const cols = table.child(rowIndex).childCount;

    let nextRow = rowIndex;
    let nextCol = colIndex + dir;

    if (nextCol >= cols) {
      nextRow++;
      nextCol = 0;
    } else if (nextCol < 0) {
      nextRow--;
      if (nextRow >= 0) {
        nextCol = table.child(nextRow).childCount - 1;
      }
    }

    if (nextRow < 0) return false;

    if (nextRow >= rows) {
      if (dispatch) {
        const lastRow = table.child(rows - 1);
        const newCells: DocNode[] = [];
        for (let c = 0; c < lastRow.childCount; c++) {
          newCells.push(makeEmptyCell(state, false, lastRow.child(c).attrs.align));
        }
        const newRow = state.schema.nodes.table_row.create(null, newCells);
        const nextTable = table.copy(table.content.append(Fragment.from(newRow)));
        const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, nextTable);
        const targetPos = getCellTextPos(nextTable, tablePos, rows, 0);
        tr.setSelection(TextSelection.create(tr.doc, Math.min(targetPos, tr.doc.content.size)));
        dispatch(tr.scrollIntoView());
      }
      return true;
    }

    if (dispatch) {
      const targetPos = getCellTextPos(table, tablePos, nextRow, nextCol);
      dispatch(
        state.tr
          .setSelection(TextSelection.create(state.doc, Math.min(targetPos, state.doc.content.size)))
          .scrollIntoView()
      );
    }
    return true;
  };
}

/** Appends a new table row directly below the active row. */
export function addRowAfter(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const ctx = findTableContext(state);
  if (!ctx) return false;
  if (dispatch) {
    const { table, tablePos, rowIndex } = ctx;
    const refRow = table.child(rowIndex);
    const cells: DocNode[] = [];
    for (let c = 0; c < refRow.childCount; c++) {
      cells.push(makeEmptyCell(state, false, refRow.child(c).attrs.align));
    }
    const newRow = state.schema.nodes.table_row.create(null, cells);
    const nextRows: DocNode[] = [];
    for (let r = 0; r < table.childCount; r++) {
      nextRows.push(table.child(r));
      if (r === rowIndex) nextRows.push(newRow);
    }
    const nextTable = table.copy(Fragment.fromArray(nextRows));
    const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, nextTable);
    const caret = getCellTextPos(nextTable, tablePos, rowIndex + 1, ctx.colIndex);
    tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, tr.doc.content.size)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Deletes the active table row (or the entire table if only 1 row remains). */
export function deleteRow(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const ctx = findTableContext(state);
  if (!ctx) return false;
  if (ctx.table.childCount <= 1) {
    return deleteTable(state, dispatch);
  }
  if (dispatch) {
    const { table, tablePos, rowIndex, colIndex } = ctx;
    const nextRows: DocNode[] = [];
    for (let r = 0; r < table.childCount; r++) {
      if (r !== rowIndex) nextRows.push(table.child(r));
    }
    const nextTable = table.copy(Fragment.fromArray(nextRows));
    const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, nextTable);
    const nextRow = Math.min(rowIndex, nextTable.childCount - 1);
    const caret = getCellTextPos(
      nextTable,
      tablePos,
      nextRow,
      Math.min(colIndex, nextTable.child(nextRow).childCount - 1)
    );
    tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, tr.doc.content.size)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Inserts a new column immediately to the right of the active column. */
export function addColumnAfter(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const ctx = findTableContext(state);
  if (!ctx) return false;
  if (dispatch) {
    const { table, tablePos, rowIndex, colIndex } = ctx;
    const nextRows: DocNode[] = [];
    for (let r = 0; r < table.childCount; r++) {
      const row = table.child(r);
      const nextCells: DocNode[] = [];
      for (let c = 0; c < row.childCount; c++) {
        const cell = row.child(c);
        nextCells.push(cell);
        if (c === colIndex) {
          nextCells.push(makeEmptyCell(state, cell.type.name === 'table_header'));
        }
      }
      nextRows.push(row.copy(Fragment.fromArray(nextCells)));
    }
    const nextTable = table.copy(Fragment.fromArray(nextRows));
    const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, nextTable);
    const caret = getCellTextPos(nextTable, tablePos, rowIndex, colIndex + 1);
    tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, tr.doc.content.size)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Deletes the active column (or the entire table if only 1 column remains). */
export function deleteColumn(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const ctx = findTableContext(state);
  if (!ctx) return false;
  if (ctx.table.child(0).childCount <= 1) {
    return deleteTable(state, dispatch);
  }
  if (dispatch) {
    const { table, tablePos, rowIndex, colIndex } = ctx;
    const nextRows: DocNode[] = [];
    for (let r = 0; r < table.childCount; r++) {
      const row = table.child(r);
      const nextCells: DocNode[] = [];
      for (let c = 0; c < row.childCount; c++) {
        if (c !== colIndex) nextCells.push(row.child(c));
      }
      nextRows.push(row.copy(Fragment.fromArray(nextCells)));
    }
    const nextTable = table.copy(Fragment.fromArray(nextRows));
    const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, nextTable);
    const nextCol = Math.min(colIndex, nextTable.child(rowIndex).childCount - 1);
    const caret = getCellTextPos(nextTable, tablePos, rowIndex, nextCol);
    tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, tr.doc.content.size)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Deletes the entire enclosing table, inserting an empty paragraph if the document would become empty. */
export function deleteTable(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const ctx = findTableContext(state);
  if (!ctx) return false;
  if (dispatch) {
    const { table, tablePos } = ctx;
    let tr = state.tr.delete(tablePos, tablePos + table.nodeSize);
    if (tr.doc.childCount === 0) {
      tr = tr.insert(0, state.schema.nodes.paragraph.create());
    }
    tr.setSelection(TextSelection.create(tr.doc, Math.min(tablePos + 1, tr.doc.content.size)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Updates an attribute (e.g. `align`) across all cells in the active column. */
export function setCellAttr(name: string, value: unknown) {
  return (state: EditorState, dispatch?: (tr: Transaction) => void): boolean => {
    const ctx = findTableContext(state);
    if (!ctx) return false;
    if (dispatch) {
      const { table, tablePos, colIndex } = ctx;
      const nextRows: DocNode[] = [];
      for (let r = 0; r < table.childCount; r++) {
        const row = table.child(r);
        const nextCells: DocNode[] = [];
        for (let c = 0; c < row.childCount; c++) {
          const cell = row.child(c);
          if (c === colIndex) {
            nextCells.push(cell.type.create({ ...cell.attrs, [name]: value }, cell.content, cell.marks));
          } else {
            nextCells.push(cell);
          }
        }
        nextRows.push(row.copy(Fragment.fromArray(nextCells)));
      }
      const nextTable = table.copy(Fragment.fromArray(nextRows));
      const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, nextTable);
      const caret = getCellTextPos(nextTable, tablePos, ctx.rowIndex, colIndex);
      tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, tr.doc.content.size)));
      dispatch(tr);
    }
    return true;
  };
}

/** Inserts a new table row directly above the active row (or right below header if in header). */
export function addRowBefore(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const ctx = findTableContext(state);
  if (!ctx) return false;
  if (dispatch) {
    const { table, tablePos, rowIndex, colIndex } = ctx;
    const insertIdx = rowIndex === 0 ? 1 : rowIndex;
    const refRow = table.child(Math.min(insertIdx, table.childCount - 1));
    const cells: DocNode[] = [];
    for (let c = 0; c < refRow.childCount; c++) {
      cells.push(makeEmptyCell(state, false, refRow.child(c).attrs.align));
    }
    const newRow = state.schema.nodes.table_row.create(null, cells);
    const nextRows: DocNode[] = [];
    for (let r = 0; r < table.childCount; r++) {
      if (r === insertIdx) nextRows.push(newRow);
      nextRows.push(table.child(r));
    }
    if (insertIdx >= table.childCount) nextRows.push(newRow);
    const nextTable = table.copy(Fragment.fromArray(nextRows));
    const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, nextTable);
    const caret = getCellTextPos(nextTable, tablePos, insertIdx, colIndex);
    tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, tr.doc.content.size)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Inserts a new column immediately to the left of the active column. */
export function addColumnBefore(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const ctx = findTableContext(state);
  if (!ctx) return false;
  if (dispatch) {
    const { table, tablePos, rowIndex, colIndex } = ctx;
    const nextRows: DocNode[] = [];
    for (let r = 0; r < table.childCount; r++) {
      const row = table.child(r);
      const nextCells: DocNode[] = [];
      for (let c = 0; c < row.childCount; c++) {
        const cell = row.child(c);
        if (c === colIndex) {
          nextCells.push(makeEmptyCell(state, cell.type.name === 'table_header'));
        }
        nextCells.push(cell);
      }
      nextRows.push(row.copy(Fragment.fromArray(nextCells)));
    }
    const nextTable = table.copy(Fragment.fromArray(nextRows));
    const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, nextTable);
    const caret = getCellTextPos(nextTable, tablePos, rowIndex, colIndex);
    tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, tr.doc.content.size)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Moves the active body row one position up (preserving header row at index 0). */
export function moveRowUp(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const ctx = findTableContext(state);
  if (!ctx || ctx.rowIndex < 2) return false;
  if (dispatch) {
    const { table, tablePos, rowIndex, colIndex } = ctx;
    const nextRows: DocNode[] = [];
    for (let r = 0; r < table.childCount; r++) {
      nextRows.push(table.child(r));
    }
    const tmp = nextRows[rowIndex - 1];
    nextRows[rowIndex - 1] = nextRows[rowIndex];
    nextRows[rowIndex] = tmp;
    const nextTable = table.copy(Fragment.fromArray(nextRows));
    const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, nextTable);
    const caret = getCellTextPos(nextTable, tablePos, rowIndex - 1, colIndex);
    tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, tr.doc.content.size)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Moves the active body row one position down. */
export function moveRowDown(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const ctx = findTableContext(state);
  if (!ctx || ctx.rowIndex < 1 || ctx.rowIndex >= ctx.table.childCount - 1) return false;
  if (dispatch) {
    const { table, tablePos, rowIndex, colIndex } = ctx;
    const nextRows: DocNode[] = [];
    for (let r = 0; r < table.childCount; r++) {
      nextRows.push(table.child(r));
    }
    const tmp = nextRows[rowIndex + 1];
    nextRows[rowIndex + 1] = nextRows[rowIndex];
    nextRows[rowIndex] = tmp;
    const nextTable = table.copy(Fragment.fromArray(nextRows));
    const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, nextTable);
    const caret = getCellTextPos(nextTable, tablePos, rowIndex + 1, colIndex);
    tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, tr.doc.content.size)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Moves the active column one position left across all rows. */
export function moveColumnLeft(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const ctx = findTableContext(state);
  if (!ctx || ctx.colIndex <= 0) return false;
  if (dispatch) {
    const { table, tablePos, rowIndex, colIndex } = ctx;
    const nextRows: DocNode[] = [];
    for (let r = 0; r < table.childCount; r++) {
      const row = table.child(r);
      const cells: DocNode[] = [];
      for (let c = 0; c < row.childCount; c++) {
        cells.push(row.child(c));
      }
      const tmp = cells[colIndex - 1];
      cells[colIndex - 1] = cells[colIndex];
      cells[colIndex] = tmp;
      nextRows.push(row.copy(Fragment.fromArray(cells)));
    }
    const nextTable = table.copy(Fragment.fromArray(nextRows));
    const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, nextTable);
    const caret = getCellTextPos(nextTable, tablePos, rowIndex, colIndex - 1);
    tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, tr.doc.content.size)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Moves the active column one position right across all rows. */
export function moveColumnRight(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const ctx = findTableContext(state);
  if (!ctx || ctx.colIndex >= ctx.table.child(0).childCount - 1) return false;
  if (dispatch) {
    const { table, tablePos, rowIndex, colIndex } = ctx;
    const nextRows: DocNode[] = [];
    for (let r = 0; r < table.childCount; r++) {
      const row = table.child(r);
      const cells: DocNode[] = [];
      for (let c = 0; c < row.childCount; c++) {
        cells.push(row.child(c));
      }
      const tmp = cells[colIndex + 1];
      cells[colIndex + 1] = cells[colIndex];
      cells[colIndex] = tmp;
      nextRows.push(row.copy(Fragment.fromArray(cells)));
    }
    const nextTable = table.copy(Fragment.fromArray(nextRows));
    const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, nextTable);
    const caret = getCellTextPos(nextTable, tablePos, rowIndex, colIndex + 1);
    tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, tr.doc.content.size)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Resizes the active table to `targetRows` x `targetCols` while preserving existing cells. */
export function resizeTableDimensions(targetRows: number, targetCols: number) {
  return (state: EditorState, dispatch?: (tr: Transaction) => void): boolean => {
    const ctx = findTableContext(state);
    if (!ctx) return false;
    const rows = Math.max(2, Math.min(50, Math.round(targetRows)));
    const cols = Math.max(1, Math.min(20, Math.round(targetCols)));
    if (dispatch) {
      const { table, tablePos } = ctx;
      const headerRef = table.child(0);
      const nextRows: DocNode[] = [];
      for (let r = 0; r < rows; r++) {
        const srcRow = r < table.childCount ? table.child(r) : null;
        const isHeader = r === 0;
        const cells: DocNode[] = [];
        for (let c = 0; c < cols; c++) {
          if (srcRow && c < srcRow.childCount) {
            cells.push(srcRow.child(c));
          } else {
            const align = c < headerRef.childCount ? headerRef.child(c).attrs.align : null;
            cells.push(makeEmptyCell(state, isHeader, align));
          }
        }
        nextRows.push(state.schema.nodes.table_row.create(null, cells));
      }
      const nextTable = table.copy(Fragment.fromArray(nextRows));
      const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, nextTable);
      const nextR = Math.min(ctx.rowIndex, rows - 1);
      const nextC = Math.min(ctx.colIndex, cols - 1);
      const caret = getCellTextPos(nextTable, tablePos, nextR, nextC);
      tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, tr.doc.content.size)));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Table editing interaction plugin (arrow/Enter cell boundaries). */
export function tableEditing(): Plugin {
  return new Plugin({});
}

/** Table column width drag-resizing plugin persisting `colwidth` on table column cells. */
export function columnResizing(): Plugin {
  return new Plugin({
    view(editorView) {
      let dragging = false;
      let startX = 0;
      let startWidth = 80;
      let activeColIndex = -1;
      let activeTableEl: HTMLTableElement | null = null;
      let lastWidth = 80;

      const findEdgeCell = (e: MouseEvent): HTMLTableCellElement | null => {
        // The window-level listener also sees moves whose target is the document or the window.
        const target = e.target instanceof Element ? e.target : null;
        const cell = target?.closest('td, th') as HTMLTableCellElement | null;
        if (!cell || !editorView.dom.contains(cell)) return null;
        const rect = cell.getBoundingClientRect();
        if (Math.abs(rect.right - e.clientX) <= 6) {
          return cell;
        }
        return null;
      };

      const onMouseMove = (e: MouseEvent) => {
        if (dragging && activeTableEl && activeColIndex >= 0) {
          const nextW = Math.max(48, Math.round(startWidth + (e.clientX - startX)));
          lastWidth = nextW;
          for (const row of Array.from(activeTableEl.rows)) {
            const cell = row.cells[activeColIndex];
            if (cell) {
              cell.style.width = `${nextW}px`;
              cell.style.minWidth = `${nextW}px`;
            }
          }
          return;
        }
        const edgeCell = findEdgeCell(e);
        editorView.dom.style.cursor = edgeCell ? 'col-resize' : '';
      };

      const onMouseUp = () => {
        if (!dragging) return;
        dragging = false;
        editorView.dom.style.cursor = '';
        if (activeTableEl && activeColIndex >= 0) {
          const tablePos = editorView.posAtDOM(activeTableEl, 0);
          const { doc } = editorView.state;
          const $pos = doc.resolve(Math.max(0, Math.min(tablePos, doc.content.size)));
          for (let d = $pos.depth; d >= 0; d--) {
            const candidate = $pos.node(d);
            if (candidate.type.name === 'table') {
              const tPos = $pos.before(d);
              const nextRows: DocNode[] = [];
              for (let r = 0; r < candidate.childCount; r++) {
                const row = candidate.child(r);
                const nextCells: DocNode[] = [];
                for (let c = 0; c < row.childCount; c++) {
                  const cell = row.child(c);
                  if (c === activeColIndex) {
                    nextCells.push(
                      cell.type.create({ ...cell.attrs, colwidth: [lastWidth] }, cell.content, cell.marks)
                    );
                  } else {
                    nextCells.push(cell);
                  }
                }
                nextRows.push(row.copy(Fragment.fromArray(nextCells)));
              }
              const nextTable = candidate.copy(Fragment.fromArray(nextRows));
              editorView.dispatch(editorView.state.tr.replaceWith(tPos, tPos + candidate.nodeSize, nextTable));
              break;
            }
          }
        }
        activeTableEl = null;
        activeColIndex = -1;
      };

      const onMouseDown = (e: MouseEvent) => {
        const edgeCell = findEdgeCell(e);
        if (!edgeCell) return;
        const tableEl = edgeCell.closest('table') as HTMLTableElement | null;
        if (!tableEl) return;
        e.preventDefault();
        e.stopPropagation();
        dragging = true;
        startX = e.clientX;
        startWidth = edgeCell.getBoundingClientRect().width || 80;
        lastWidth = Math.round(startWidth);
        activeColIndex = edgeCell.cellIndex;
        activeTableEl = tableEl;
      };

      editorView.dom.addEventListener('mousemove', onMouseMove);
      editorView.dom.addEventListener('mousedown', onMouseDown);
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);

      return {
        destroy() {
          editorView.dom.removeEventListener('mousemove', onMouseMove);
          editorView.dom.removeEventListener('mousedown', onMouseDown);
          window.removeEventListener('mousemove', onMouseMove);
          window.removeEventListener('mouseup', onMouseUp);
        }
      };
    }
  });
}
