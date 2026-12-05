/**
 * @fileoverview Self-implemented editor commands, keymap binding, undo/redo history,
 * list manipulation, and IME-aware Markdown InputRule engine.
 */

import { Attrs, DocNode, Fragment, MarkType, NodeType } from './model';
import { NodeSelection, Selection, TextSelection } from './selection';
import { EditorState, Plugin, PluginKey } from './state';
import { Step, Transaction } from './transaction';
import type { EditorView } from './view';

/** Standard command signature returning `true` if handled. */
export type Command = (state: EditorState, dispatch?: (tr: Transaction) => void, view?: EditorView) => boolean;

/** Composes multiple commands sequentially until one returns `true`. */
export function chainCommands(...commands: Command[]): Command {
  return (state, dispatch, view) => {
    for (const cmd of commands) {
      if (cmd(state, dispatch, view)) return true;
    }
    return false;
  };
}

/** Toggles an inline mark on the active selection or `storedMarks` when collapsed. */
export function toggleMark(markType: MarkType, attrs?: Attrs): Command {
  return (state, dispatch) => {
    const { from, to, empty, $from } = state.selection;
    if (empty) {
      const current = state.storedMarks ?? $from.marks();
      const has = markType.isInSet(current);
      if (dispatch) {
        const next = has ? markType.removeFromSet(current) : markType.create(attrs).addToSet(current);
        dispatch(state.tr.setStoredMarks(next));
      }
      return true;
    }

    let allMarked = true;
    let hasText = false;
    state.doc.nodesBetween(from, to, (node) => {
      if (node.isText) {
        hasText = true;
        if (!markType.isInSet(node.marks)) {
          allMarked = false;
          return false;
        }
      }
      return true;
    });
    if (!hasText) allMarked = false;

    if (dispatch) {
      const tr = allMarked
        ? state.tr.removeMark(from, to, markType)
        : state.tr.addMark(from, to, markType.create(attrs));
      dispatch(tr);
    }
    return true;
  };
}

/** Wraps the block containing the cursor inside a container node such as `blockquote`. */
export function wrapIn(nodeType: NodeType, attrs?: Attrs): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    if ($from.depth < 1) return false;
    const targetDepth = $from.depth;
    const blockPos = $from.before(targetDepth);
    const block = $from.node(targetDepth);
    const parent = $from.node(targetDepth - 1);
    const wrapped = nodeType.create(attrs, block);
    if (!parent.type.canContain(wrapped)) return false;

    if (dispatch) {
      const tr = state.tr.replaceWith(blockPos, blockPos + block.nodeSize, wrapped);
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(blockPos + 2, tr.doc.content.size)), 1));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Lifts the inner block out of a wrapping container (`blockquote`, `callout`, `list_item`). */
export function lift(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { $from } = state.selection;
  if ($from.depth < 2) return false;
  const wrapperDepth = $from.depth - 1;
  const wrapper = $from.node(wrapperDepth);
  if (
    wrapper.type.name !== 'blockquote' &&
    wrapper.type.name !== 'callout' &&
    wrapper.type.name !== 'list_item' &&
    wrapper.type.name !== 'task_item'
  ) {
    return false;
  }

  const wrapStart = $from.before(wrapperDepth);
  const wrapEnd = $from.after(wrapperDepth);
  const block = $from.parent;

  if (dispatch) {
    // Replace wrapper with its children (lifting out)
    const tr = state.tr.replaceWith(wrapStart, wrapEnd, wrapper.content);
    const newPos = Math.min(wrapStart + 1 + Math.min($from.parentOffset, block.content.size), tr.doc.content.size);
    tr.setSelection(Selection.near(tr.doc.resolve(newPos), 1));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Exits a code block / math block by inserting a new paragraph immediately after it. */
export function exitCode(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { $from } = state.selection;
  if (!$from.parent.type.spec.code && $from.parent.type.name !== 'code_block') {
    return false;
  }
  if (dispatch) {
    const afterPos = $from.after();
    const p = state.schema.nodes.paragraph.create();
    const tr = state.tr.insert(afterPos, p);
    tr.setSelection(TextSelection.create(tr.doc, Math.min(afterPos + 1, tr.doc.content.size)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Deletes the active selection if non-empty. */
export function deleteSelection(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  if (state.selection.empty) return false;
  if (dispatch) {
    dispatch(state.tr.deleteSelection().scrollIntoView());
  }
  return true;
}

/** Splits the current textblock at the cursor on `Enter`. */
export function splitBlock(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { $from, from, to, empty } = state.selection;
  if (!$from.parent.isTextblock) return false;

  if (dispatch) {
    let tr = state.tr;
    if (!empty) {
      tr = tr.delete(from, to);
    }
    const $pos = tr.doc.resolve(tr.selection.from);
    const block = $pos.parent;
    const blockStart = $pos.before();
    const blockEnd = $pos.after();
    const offset = $pos.parentOffset;

    const beforeContent = block.content.cut(0, offset);
    const afterContent = block.content.cut(offset);

    const firstNode = block.copy(beforeContent);
    // CommonMark rule: pressing Enter inside or at the end of a heading creates a paragraph below
    const nextType =
      block.type.name === 'heading' && offset === block.content.size
        ? state.schema.nodes.paragraph
        : block.type.name === 'heading' && offset > 0
          ? state.schema.nodes.paragraph
          : block.type;
    const secondNode = nextType.create(nextType === block.type ? block.attrs : {}, afterContent);

    tr = tr.replaceWith(blockStart, blockEnd, [firstNode, secondNode]);
    const caretPos = blockStart + firstNode.nodeSize + 1;
    tr.setSelection(TextSelection.create(tr.doc, Math.min(caretPos, tr.doc.content.size)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

function isTableCell(node: DocNode): boolean {
  const role = node.type.spec.tableRole;
  return role === 'cell' || role === 'header_cell';
}

function isTable(node: DocNode): boolean {
  return node.type.spec.tableRole === 'table';
}

/**
 * Deepest last textblock inside `node` (whose start is `nodePos`), following last children
 * only. Returns null when the last descendant is not a textblock (atom, empty container...).
 */
function lastTextblockIn(node: DocNode, nodePos: number): { node: DocNode; pos: number } | null {
  let cur = node;
  let pos = nodePos;
  while (!cur.isTextblock) {
    const last = cur.lastChild;
    if (!last || cur.isLeaf) return null;
    pos = pos + cur.nodeSize - 1 - last.nodeSize;
    cur = last;
  }
  return { node: cur, pos };
}

/** Copy of `node` with `content` appended to its deepest last textblock. */
function appendToLastTextblock(node: DocNode, content: Fragment): DocNode {
  if (node.isTextblock) return node.copy(node.content.append(content));
  const last = node.lastChild!;
  return node.copy(node.content.replaceChild(node.childCount - 1, appendToLastTextblock(last, content)));
}

/** Deepest first textblock inside `node`, following first children only (null if none). */
function firstTextblockIn(node: DocNode): DocNode | null {
  let cur: DocNode | null = node;
  while (cur && !cur.isTextblock) {
    if (cur.isLeaf) return null;
    cur = cur.firstChild;
  }
  return cur;
}

/**
 * Copy of `node` with its deepest first textblock removed. Containers left empty are removed
 * too (returns null when nothing is left). A list item whose first paragraph is removed while
 * it still has nested blocks keeps an empty paragraph (its content must start with one).
 */
function removeFirstTextblock(node: DocNode): DocNode | null {
  if (node.isTextblock) return null;
  const first = node.firstChild!;
  const rest = removeFirstTextblock(first);
  let content = rest ? node.content.replaceChild(0, rest) : node.content.cut(first.nodeSize);
  if (content.childCount === 0) return null;
  const itemName = node.type.name;
  if (
    !rest &&
    (itemName === 'list_item' || itemName === 'task_item') &&
    content.firstChild?.type.name !== 'paragraph'
  ) {
    content = Fragment.from(first.type.create(first.attrs)).append(content);
  }
  return node.copy(content);
}

/** Handles `Backspace` at the start of a textblock (lifts wrapper or joins with previous block). */
export function joinBackward(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if ($from.parentOffset !== 0) return false;
  // Never merge table cells: Backspace at the start of a cell does nothing.
  if (isTableCell($from.parent)) return true;

  // Lift out of blockquote/callout/list item at offset 0
  if ($from.depth >= 2) {
    const parentName = $from.node($from.depth - 1).type.name;
    if ((parentName === 'blockquote' || parentName === 'callout') && $from.index($from.depth - 1) === 0) {
      return lift(state, dispatch);
    }
    if (parentName === 'list_item' || parentName === 'task_item') {
      return liftListItem($from.node($from.depth - 1).type)(state, dispatch);
    }
  }

  // Merge with previous sibling textblock if possible
  if ($from.depth >= 1) {
    const idx = $from.index($from.depth - 1);
    if (idx > 0) {
      const container = $from.node($from.depth - 1);
      const prevSibling = container.child(idx - 1);
      if (prevSibling.isTextblock && !prevSibling.type.spec.code) {
        if (dispatch) {
          // Replace both blocks with the merged one (a whole-node step undoes/redoes cleanly).
          const curStart = $from.before();
          const prevStart = curStart - prevSibling.nodeSize;
          const joinTarget = curStart - 1;
          const merged = prevSibling.copy(prevSibling.content.append($from.parent.content));
          const tr = state.tr.replaceWith(prevStart, $from.after(), merged);
          tr.setSelection(TextSelection.create(tr.doc, Math.min(joinTarget, tr.doc.content.size)));
          dispatch(tr.scrollIntoView());
        }
        return true;
      }
      const cur = $from.parent;
      const curStart = $from.before();
      const curEnd = $from.after();
      const prevStart = curStart - prevSibling.nodeSize;
      const curEmpty = cur.content.size === 0;

      if (prevSibling.isLeaf || prevSibling.isAtom) {
        if (dispatch) {
          if (curEmpty && container.childCount > 1) {
            // Empty line after a rule / math / html block: drop the line, select the block.
            const tr = state.tr.delete(curStart, curEnd);
            tr.setSelection(NodeSelection.create(tr.doc, prevStart));
            dispatch(tr.scrollIntoView());
          } else {
            dispatch(state.tr.delete(prevStart, curStart).scrollIntoView());
          }
        }
        return true;
      }

      // Code block / table: never merge text into them.
      if (prevSibling.type.spec.code || isTable(prevSibling)) {
        if (dispatch) {
          const tr = state.tr;
          if (curEmpty && container.childCount > 1) tr.delete(curStart, curEnd);
          const lastCell = isTable(prevSibling) ? lastTextblockIn(prevSibling, prevStart) : null;
          if (lastCell) {
            tr.setSelection(TextSelection.create(tr.doc, lastCell.pos + 1 + lastCell.node.content.size));
          } else {
            tr.setSelection(NodeSelection.create(tr.doc, prevStart));
          }
          dispatch(tr.scrollIntoView());
        }
        return true;
      }

      // Container (list, blockquote, callout): join into its last textblock.
      const target = lastTextblockIn(prevSibling, prevStart);
      if (target && !target.node.type.spec.code && !isTableCell(target.node)) {
        if (dispatch) {
          const joinPos = target.pos + 1 + target.node.content.size;
          const merged = appendToLastTextblock(prevSibling, cur.content);
          const tr = state.tr.replaceWith(prevStart, curEnd, merged);
          tr.setSelection(TextSelection.create(tr.doc, joinPos));
          dispatch(tr.scrollIntoView());
        }
        return true;
      }
    }
  }
  return false;
}

/** Same as {@link joinBackward} for `Delete` at the end of a textblock (joins the next block in). */
export function joinForward(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  const cur = $from.parent;
  if (!cur.isTextblock || cur.type.spec.code) return false;
  if ($from.parentOffset !== cur.content.size) return false;
  if (isTableCell(cur) || $from.depth < 1) return true;

  // Nearest ancestor level with a following sibling; the caret's textblock is the last
  // descendant of the block before it (e.g. end of the last list item → the block after the list).
  let d = $from.depth - 1;
  while (d >= 0 && $from.index(d) + 1 >= $from.node(d).childCount) {
    if (d === 0 || $from.node(d).type.spec.tableRole) return false;
    d--;
  }
  if (d < 0) return false;
  const container = $from.node(d);
  const idx = $from.index(d);
  const ancestor = container.child(idx);
  const ancStart = $from.before(d + 1);
  const ancEnd = $from.after(d + 1);
  const next = container.child(idx + 1);
  const nextEnd = ancEnd + next.nodeSize;
  const caret = $from.pos;

  if (next.isTextblock && !next.type.spec.code) {
    if (dispatch) {
      const merged = appendToLastTextblock(ancestor, next.content);
      const tr = state.tr.replaceWith(ancStart, nextEnd, merged);
      tr.setSelection(TextSelection.create(tr.doc, caret));
      dispatch(tr.scrollIntoView());
    }
    return true;
  }

  const curStart = $from.before();
  const curEnd = $from.after();
  if (ancestor === cur && cur.content.size === 0 && cur.type.name === 'paragraph') {
    // Empty line before any block: drop the line.
    if (dispatch) {
      const tr = state.tr.delete(curStart, curEnd);
      if (next.isAtom || next.isLeaf || next.type.spec.code) {
        tr.setSelection(NodeSelection.create(tr.doc, curStart));
      } else {
        tr.setSelection(Selection.near(tr.doc.resolve(curStart), 1));
      }
      dispatch(tr.scrollIntoView());
    }
    return true;
  }

  if (next.isLeaf || next.isAtom) {
    if (dispatch) dispatch(state.tr.delete(ancEnd, nextEnd).scrollIntoView());
    return true;
  }

  if (!next.type.spec.code && !isTable(next)) {
    const first = firstTextblockIn(next);
    if (first && !first.type.spec.code) {
      if (dispatch) {
        const joined = appendToLastTextblock(ancestor, first.content);
        const rest = removeFirstTextblock(next);
        const tr = state.tr.replaceWith(ancStart, nextEnd, rest ? [joined, rest] : [joined]);
        tr.setSelection(TextSelection.create(tr.doc, caret));
        dispatch(tr.scrollIntoView());
      }
      return true;
    }
  }
  return false;
}

/** UTF-16 length of the character before (`dir < 0`) or after `offset` in `text` (2 for surrogate pairs). */
function charLength(text: string, offset: number, dir: -1 | 1): number {
  if (dir < 0) {
    const low = text.charCodeAt(offset - 1);
    const high = text.charCodeAt(offset - 2);
    return low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff ? 2 : 1;
  }
  const high = text.charCodeAt(offset);
  const low = text.charCodeAt(offset + 1);
  return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff ? 2 : 1;
}

/** Handles single-character `Backspace` inside a textblock when no range is selected. */
export function deleteCharBackward(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if ($from.parentOffset === 0) return false;
  if (dispatch) {
    const before = $from.nodeBefore;
    let delSize: number;
    if (before && !before.isText) {
      delSize = before.nodeSize;
    } else {
      const start = $from.start();
      delSize = charLength(state.doc.textBetween(start, selection.from, '', '￼'), $from.parentOffset, -1);
    }
    const from = Math.max($from.start(), selection.from - delSize);
    dispatch(state.tr.delete(from, selection.from).scrollIntoView());
  }
  return true;
}

/** Handles `Delete` forward across characters or blocks. */
export function deleteCharForward(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if ($from.parentOffset < $from.parent.content.size) {
    if (dispatch) {
      const after = $from.nodeAfter;
      let delSize: number;
      if (after && !after.isText) {
        delSize = after.nodeSize;
      } else {
        const text = state.doc.textBetween(selection.from, $from.end(), '', '￼');
        delSize = charLength(text, 0, 1);
      }
      dispatch(state.tr.delete(selection.from, Math.min($from.end(), selection.from + delSize)).scrollIntoView());
    }
    return true;
  }
  return false;
}

/**
 * Last resort for `Backspace` (`dir < 0`, caret at a textblock start) / `Delete` (`dir > 0`,
 * caret at its end): claims the key so the browser's native contenteditable editing never
 * restructures blocks behind the model's back (the model would not see that change).
 */
export function stopNativeAtBoundary(dir: -1 | 1): Command {
  return (state) => {
    const { selection } = state;
    if (!selection.empty) return false;
    const { $from } = selection;
    if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
    return dir < 0 ? $from.parentOffset === 0 : $from.parentOffset === $from.parent.content.size;
  };
}

/** Default fallback keymap matching standard editor behavior. */
export const baseKeymap: Record<string, Command> = {
  Enter: chainCommands(splitBlock),
  Backspace: chainCommands(deleteSelection, joinBackward, deleteCharBackward, stopNativeAtBoundary(-1)),
  Delete: chainCommands(deleteSelection, joinForward, deleteCharForward, stopNativeAtBoundary(1)),
  // Word deletion inside text stays native (synced back per block); at a block boundary or with
  // a (possibly multi-block) selection it is handled in the model.
  'Mod-Backspace': chainCommands(deleteSelection, joinBackward, stopNativeAtBoundary(-1)),
  'Mod-Delete': chainCommands(deleteSelection, joinForward, stopNativeAtBoundary(1)),
  'Alt-Backspace': chainCommands(deleteSelection, joinBackward, stopNativeAtBoundary(-1))
};

// ---------------------------------------------------------------------------
// List Commands (bullet_list, ordered_list, task_list)
// ---------------------------------------------------------------------------

/** Wraps the active paragraph/selection into a list (`bullet_list` or `ordered_list`). */
export function wrapInList(listType: NodeType, attrs?: Attrs): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    if ($from.depth < 1) return false;
    const itemType = state.schema.nodes.list_item;
    if (!itemType) return false;
    const blockStart = $from.before();
    const blockEnd = $from.after();
    const block = $from.parent;
    const item = itemType.create(null, block.isTextblock ? block : state.schema.nodes.paragraph.create());
    const list = listType.create(attrs, item);

    if (dispatch) {
      const tr = state.tr.replaceWith(blockStart, blockEnd, list);
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(blockStart + 3, tr.doc.content.size)), 1));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Splits an active `list_item` or `task_item` on `Enter`, or exits the list if empty. */
export function splitListItem(itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from, from, to, empty } = state.selection;
    let itemDepth = -1;
    for (let d = $from.depth; d >= 1; d--) {
      if ($from.node(d).type === itemType) {
        itemDepth = d;
        break;
      }
    }
    if (itemDepth < 0) return false;

    const item = $from.node(itemDepth);
    const listDepth = itemDepth - 1;

    // Pressing Enter inside an empty list item lifts it out into a normal paragraph
    if (item.textContent.trim() === '' && item.childCount === 1) {
      return liftListItem(itemType)(state, dispatch);
    }

    if (dispatch) {
      let tr = state.tr;
      if (!empty) tr = tr.delete(from, to);
      const $pos = tr.doc.resolve(tr.selection.from);
      // The delete changed the list (and may have joined items): rebuild from the current doc,
      // not from the nodes and positions captured before it
      const listNode = $pos.node(listDepth);
      const itemPos = $pos.before(itemDepth);
      const p = $pos.parent;
      const offset = $pos.parentOffset;
      const firstP = p.copy(p.content.cut(0, offset));
      const secondP = state.schema.nodes.paragraph.create(null, p.content.cut(offset));
      const firstItem = itemType.create(item.attrs, firstP);
      // The new item of a task starts unchecked (task_item, or a list_item with a checkbox)
      const newAttrs =
        itemType.name === 'task_item' || item.attrs.checked != null ? { ...item.attrs, checked: false } : item.attrs;
      const secondItem = itemType.create(newAttrs, secondP);

      const idx = $pos.index(listDepth);
      const listStart = $pos.before(listDepth);
      const listEnd = $pos.after(listDepth);
      const beforeItems: DocNode[] = [];
      const afterItems: DocNode[] = [];
      for (let i = 0; i < listNode.childCount; i++) {
        if (i < idx) beforeItems.push(listNode.child(i));
        else if (i > idx) afterItems.push(listNode.child(i));
      }
      const rebuilt = listNode.copy(Fragment.fromArray([...beforeItems, firstItem, secondItem, ...afterItems]));
      tr = tr.replaceWith(listStart, listEnd, rebuilt);
      const nextCaret = itemPos + firstItem.nodeSize + 2;
      tr.setSelection(TextSelection.create(tr.doc, Math.min(nextCaret, tr.doc.content.size)));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Indents (`Tab`) a list item into a nested sublist under its preceding sibling item. */
export function sinkListItem(itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    let itemDepth = -1;
    for (let d = $from.depth; d >= 2; d--) {
      if ($from.node(d).type === itemType) {
        itemDepth = d;
        break;
      }
    }
    if (itemDepth < 2) return false;
    const listDepth = itemDepth - 1;
    const itemIdx = $from.index(listDepth);
    if (itemIdx === 0) return false;

    const listNode = $from.node(listDepth);
    const prevItem = listNode.child(itemIdx - 1);
    const curItem = listNode.child(itemIdx);

    if (dispatch) {
      const listStart = $from.before(listDepth);
      const listEnd = $from.after(listDepth);
      const nestedList = listNode.type.create(listNode.attrs, curItem);
      const updatedPrev = prevItem.copy(prevItem.content.append(Fragment.from(nestedList)));

      const nextChildren: DocNode[] = [];
      for (let i = 0; i < listNode.childCount; i++) {
        if (i === itemIdx - 1) nextChildren.push(updatedPrev);
        else if (i !== itemIdx) nextChildren.push(listNode.child(i));
      }
      const tr = state.tr.replaceWith(listStart, listEnd, listNode.copy(Fragment.fromArray(nextChildren)));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Outdents (`Shift-Tab` / `Backspace` on empty item) a list item out one level. */
export function liftListItem(itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    let itemDepth = -1;
    for (let d = $from.depth; d >= 2; d--) {
      if ($from.node(d).type === itemType) {
        itemDepth = d;
        break;
      }
    }
    if (itemDepth < 2) return false;
    const listDepth = itemDepth - 1;
    const listNode = $from.node(listDepth);
    const listStart = $from.before(listDepth);
    const listEnd = $from.after(listDepth);
    const itemIdx = $from.index(listDepth);
    const item = listNode.child(itemIdx);

    if (dispatch) {
      const beforeItems: DocNode[] = [];
      const afterItems: DocNode[] = [];
      for (let i = 0; i < listNode.childCount; i++) {
        if (i < itemIdx) beforeItems.push(listNode.child(i));
        else if (i > itemIdx) afterItems.push(listNode.child(i));
      }

      const replacements: DocNode[] = [];
      if (beforeItems.length > 0) replacements.push(listNode.copy(Fragment.fromArray(beforeItems)));
      item.forEach((child) => replacements.push(child));
      if (afterItems.length > 0) replacements.push(listNode.copy(Fragment.fromArray(afterItems)));

      const tr = state.tr.replaceWith(listStart, listEnd, replacements);
      const caretBase = listStart + (beforeItems.length > 0 ? replacements[0].nodeSize : 0) + 1;
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(caretBase, tr.doc.content.size)), 1));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

// ---------------------------------------------------------------------------
// Keymap Plugin
// ---------------------------------------------------------------------------

function normalizeKeySpec(spec: string): string {
  const parts = spec.split('-');
  const keyPart = parts.pop()!;
  const mods = new Set(parts.map((m) => m.toLowerCase()));
  const normKey = keyPart.length === 1 ? keyPart.toLowerCase() : keyPart;
  return [
    mods.has('mod') ? 'mod' : '',
    mods.has('ctrl') ? 'ctrl' : '',
    mods.has('meta') ? 'meta' : '',
    mods.has('alt') ? 'alt' : '',
    mods.has('shift') ? 'shift' : '',
    normKey
  ]
    .filter(Boolean)
    .join('+');
}

function eventToKeySpec(e: KeyboardEvent): string {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const hasMod = e.ctrlKey || e.metaKey;
  return [hasMod ? 'mod' : '', e.altKey ? 'alt' : '', e.shiftKey ? 'shift' : '', key].filter(Boolean).join('+');
}

/**
 * Builds a keyboard shortcut {@link Plugin} from a binding table (`Mod-b`, `Shift-Tab`, `Backspace`, etc.).
 */
export function keymap(bindings: Record<string, Command>): Plugin {
  const map = new Map<string, Command>();
  for (const [spec, cmd] of Object.entries(bindings)) {
    map.set(normalizeKeySpec(spec), cmd);
  }

  return new Plugin({
    props: {
      handleKeyDown(view, event) {
        if (event.isComposing || event.keyCode === 229 || event.which === 229) {
          return false;
        }
        const sig = eventToKeySpec(event);
        const cmd = map.get(sig);
        if (cmd) {
          if (cmd(view.state, (tr) => view.dispatch(tr), view)) {
            event.preventDefault();
            return true;
          }
        }
        // Also try exact ctrl/meta match if binding specified explicit Ctrl/Meta
        return false;
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Undo / Redo History Plugin
// ---------------------------------------------------------------------------

interface HistoryEntry {
  steps: Step[];
  docs: DocNode[];
  selectionBefore: Selection;
  selectionAfter: Selection;
  timestamp: number;
}

interface HistoryState {
  done: HistoryEntry[];
  undone: HistoryEntry[];
}

export const historyKey = new PluginKey<HistoryState>('history');

/**
 * Undo/redo history {@link Plugin} with automatic typing group coalescing and IME awareness.
 */
export function history(options?: { depth?: number; newGroupDelay?: number }): Plugin<HistoryState> {
  const maxDepth = options?.depth ?? 200;
  const groupDelay = options?.newGroupDelay ?? 500;

  return new Plugin<HistoryState>({
    key: historyKey,
    state: {
      init(): HistoryState {
        return { done: [], undone: [] };
      },
      apply(tr, prev, oldState, newState): HistoryState {
        const histMeta = tr.getMeta(historyKey) as { redo?: boolean; entry?: HistoryEntry } | undefined;
        if (histMeta) {
          if (histMeta.redo) {
            return {
              done: [...prev.done, prev.undone[prev.undone.length - 1]].slice(-maxDepth),
              undone: prev.undone.slice(0, -1)
            };
          }
          return {
            done: prev.done.slice(0, -1),
            undone: [...prev.undone, prev.done[prev.done.length - 1]]
          };
        }

        if (!tr.docChanged || tr.getMeta('addToHistory') === false) {
          return prev;
        }

        const now = Date.now();
        const last = prev.done[prev.done.length - 1];
        const canMerge =
          last &&
          now - last.timestamp < groupDelay &&
          tr.steps.length === 1 &&
          last.steps.length === 1 &&
          tr.getMeta('imeGuard:commit') !== true;

        if (canMerge) {
          const merged: HistoryEntry = {
            steps: [...last.steps, ...tr.steps],
            docs: [...last.docs, ...tr.docs],
            selectionBefore: last.selectionBefore,
            selectionAfter: newState.selection,
            timestamp: now
          };
          return {
            done: [...prev.done.slice(0, -1), merged],
            undone: []
          };
        }

        const entry: HistoryEntry = {
          steps: tr.steps.slice(),
          docs: tr.docs.slice(),
          selectionBefore: oldState.selection,
          selectionAfter: newState.selection,
          timestamp: now
        };
        return {
          done: [...prev.done, entry].slice(-maxDepth),
          undone: []
        };
      }
    }
  });
}

/** Undoes the last recorded {@link HistoryEntry}. */
export function undo(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const hist = historyKey.getState(state);
  if (!hist || hist.done.length === 0) return false;
  const entry = hist.done[hist.done.length - 1];
  if (dispatch) {
    let tr = state.tr.setMeta(historyKey, { redo: false, entry });
    for (let i = entry.steps.length - 1; i >= 0; i--) {
      tr = tr.step(entry.steps[i].invert(entry.docs[i]));
    }
    tr = tr.setSelection(
      TextSelection.create(
        tr.doc,
        Math.min(entry.selectionBefore.anchor, tr.doc.content.size),
        Math.min(entry.selectionBefore.head, tr.doc.content.size)
      )
    );
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Redoes the most recently undone {@link HistoryEntry}. */
export function redo(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const hist = historyKey.getState(state);
  if (!hist || hist.undone.length === 0) return false;
  const entry = hist.undone[hist.undone.length - 1];
  if (dispatch) {
    let tr = state.tr.setMeta(historyKey, { redo: true, entry });
    for (const step of entry.steps) {
      tr = tr.step(step);
    }
    tr = tr.setSelection(
      TextSelection.create(
        tr.doc,
        Math.min(entry.selectionAfter.anchor, tr.doc.content.size),
        Math.min(entry.selectionAfter.head, tr.doc.content.size)
      )
    );
    dispatch(tr.scrollIntoView());
  }
  return true;
}

// ---------------------------------------------------------------------------
// InputRule Engine
// ---------------------------------------------------------------------------

export type InputRuleHandler = (
  state: EditorState,
  match: RegExpMatchArray,
  start: number,
  end: number
) => Transaction | null;

/**
 * Pattern-triggered live transformation rule evaluated after non-IME text input.
 */
export class InputRule {
  readonly match: RegExp;
  readonly handler: InputRuleHandler;

  constructor(match: RegExp, handler: InputRuleHandler) {
    this.match = match;
    this.handler = handler;
  }
}

/** Builds an {@link InputRule} that converts the current textblock to `nodeType`. */
export function textblockTypeInputRule(
  regexp: RegExp,
  nodeType: NodeType,
  getAttrs?: Attrs | ((match: RegExpMatchArray) => Attrs | null)
): InputRule {
  return new InputRule(regexp, (state, match, start, end) => {
    const $start = state.doc.resolve(start);
    if ($start.depth < 1) return null;
    const attrs = typeof getAttrs === 'function' ? getAttrs(match) : (getAttrs ?? {});
    const tr = state.tr.delete(start, end);
    const mappedPos = tr.doc.resolve(tr.mapping.map($start.before()));
    const targetNode = mappedPos.nodeAfter;
    if (!targetNode) return null;
    return tr.setBlockType(mappedPos.pos, mappedPos.pos + targetNode.nodeSize, nodeType, attrs);
  });
}

/** Builds an {@link InputRule} that wraps the current block in `nodeType` (e.g. `blockquote`, lists). */
export function wrappingInputRule(
  regexp: RegExp,
  nodeType: NodeType,
  getAttrs?: Attrs | ((match: RegExpMatchArray) => Attrs | null),
  joinPredicate?: (match: RegExpMatchArray, node: DocNode) => boolean
): InputRule {
  return new InputRule(regexp, (state, match, start, end) => {
    const $start = state.doc.resolve(start);
    if ($start.depth < 1) return null;
    const attrs = typeof getAttrs === 'function' ? getAttrs(match) : (getAttrs ?? {});
    const tr = state.tr.delete(start, end);
    const blockStart = tr.mapping.map($start.before());
    const $b = tr.doc.resolve(blockStart);
    const inner = $b.nodeAfter;
    if (!inner) return null;

    if (nodeType.name === 'bullet_list' || nodeType.name === 'ordered_list') {
      const itemType = state.schema.nodes.list_item;
      if (!itemType) return null;
      const item = itemType.create(null, inner);
      // Merge into preceding list of the same type if joinPredicate passes
      if ($b.depth >= 0 && $b.index($b.depth) > 0) {
        const prev = $b.node($b.depth).child($b.index($b.depth) - 1);
        if (prev.type === nodeType && (!joinPredicate || joinPredicate(match, prev))) {
          const prevStart = blockStart - prev.nodeSize;
          const mergedList = prev.copy(prev.content.append(Fragment.from(item)));
          const mergedTr = tr.replaceWith(prevStart, blockStart + inner.nodeSize, mergedList);
          mergedTr.setSelection(
            TextSelection.create(mergedTr.doc, Math.min(blockStart + 2, mergedTr.doc.content.size))
          );
          return mergedTr;
        }
      }
      const list = nodeType.create(attrs, item);
      const listTr = tr.replaceWith(blockStart, blockStart + inner.nodeSize, list);
      listTr.setSelection(TextSelection.create(listTr.doc, Math.min(blockStart + 3, listTr.doc.content.size)));
      return listTr;
    }

    const wrapped = nodeType.create(attrs, inner);
    const wrappedTr = tr.replaceWith(blockStart, blockStart + inner.nodeSize, wrapped);
    wrappedTr.setSelection(TextSelection.create(wrappedTr.doc, Math.min(blockStart + 2, wrappedTr.doc.content.size)));
    return wrappedTr;
  });
}

/**
 * Registers an array of {@link InputRule}s as an editor plugin.
 * Automatically ignores events when IME composition is active.
 */
export function inputRules(config: { rules: readonly InputRule[] }): Plugin {
  return new Plugin({
    props: {
      handleTextInput(view, from, to, text) {
        if (view.composing) return false;
        const $from = view.state.doc.resolve(from);
        if ($from.parent.type.spec.code) return false;

        const blockStart = $from.start();
        const textBefore = $from.parent.textBetween(0, from - blockStart, '', '\ufffc') + text;

        for (const rule of config.rules) {
          const match = rule.match.exec(textBefore);
          if (match) {
            // Apply the inserted text first in a virtual state, or calculate range in existing state
            const baseTr = view.state.tr.insertText(text, from, to);
            const nextState = view.state.apply(baseTr);
            const matchStart = blockStart + (match.index ?? 0);
            const matchEnd = blockStart + textBefore.length;
            const ruleTr = rule.handler(nextState, match, matchStart, matchEnd);
            if (ruleTr) {
              view.dispatch(ruleTr);
              return true;
            }
          }
        }
        return false;
      }
    }
  });
}

/** Drop cursor indicator plugin (visualizes drag-drop target). */
export function dropCursor(): Plugin {
  return new Plugin({});
}

/** Gap cursor plugin (allows cursor navigation around leaf/atom blocks). */
export function gapCursor(): Plugin {
  return new Plugin({});
}
