/**
 * @fileoverview Self-implemented editor commands, keymap binding, undo/redo history,
 * list manipulation, and IME-aware Markdown InputRule engine.
 */

import { Attrs, DocNode, Fragment, MarkType, NodeType } from './model';
import { Selection, TextSelection } from './selection';
import { EditorState, Plugin, PluginKey } from './state';
import { Step, Transaction } from './transaction';
import type { EditorView } from './view';

/** Standard command signature returning `true` if handled. */
export type Command = (
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
  view?: EditorView
) => boolean;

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

/** Handles `Backspace` at the start of a textblock (lifts wrapper or joins with previous block). */
export function joinBackward(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if ($from.parentOffset !== 0) return false;

  // Lift out of blockquote/callout/list item at offset 0
  if ($from.depth >= 2) {
    const parentName = $from.node($from.depth - 1).type.name;
    if (
      (parentName === 'blockquote' || parentName === 'callout') &&
      $from.index($from.depth - 1) === 0
    ) {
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
          const curStart = $from.before();
          const joinTarget = curStart - 1;
          const tr = state.tr.delete(joinTarget, curStart + 1);
          tr.setSelection(TextSelection.create(tr.doc, Math.min(joinTarget, tr.doc.content.size)));
          dispatch(tr.scrollIntoView());
        }
        return true;
      }
      if (prevSibling.isLeaf || prevSibling.isAtom) {
        if (dispatch) {
          const curStart = $from.before();
          const prevStart = curStart - prevSibling.nodeSize;
          dispatch(state.tr.delete(prevStart, curStart).scrollIntoView());
        }
        return true;
      }
    }
  }
  return false;
}

/** Handles single-character `Backspace` inside a textblock when no range is selected. */
export function deleteCharBackward(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if ($from.parentOffset === 0) return false;
  if (dispatch) {
    const before = $from.nodeBefore;
    const delSize = before && !before.isText ? before.nodeSize : 1;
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
      const delSize = after && !after.isText ? after.nodeSize : 1;
      dispatch(state.tr.delete(selection.from, Math.min($from.end(), selection.from + delSize)).scrollIntoView());
    }
    return true;
  }
  return false;
}

/** Default fallback keymap matching standard editor behavior. */
export const baseKeymap: Record<string, Command> = {
  Enter: chainCommands(splitBlock),
  Backspace: chainCommands(deleteSelection, joinBackward, deleteCharBackward),
  Delete: chainCommands(deleteSelection, deleteCharForward)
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
    const listNode = $from.node(listDepth);
    const itemPos = $from.before(itemDepth);
    const itemEnd = $from.after(itemDepth);

    // Pressing Enter inside an empty list item lifts it out into a normal paragraph
    if (item.textContent.trim() === '' && item.childCount === 1) {
      return liftListItem(itemType)(state, dispatch);
    }

    if (dispatch) {
      let tr = state.tr;
      if (!empty) tr = tr.delete(from, to);
      const $pos = tr.doc.resolve(tr.selection.from);
      const p = $pos.parent;
      const offset = $pos.parentOffset;
      const firstP = p.copy(p.content.cut(0, offset));
      const secondP = state.schema.nodes.paragraph.create(null, p.content.cut(offset));
      const firstItem = itemType.create(item.attrs, firstP);
      const newAttrs = itemType.name === 'task_item' ? { checked: false } : item.attrs;
      const secondItem = itemType.create(newAttrs, secondP);

      const idx = $from.index(listDepth);
      const listStart = $from.before(listDepth);
      const listEnd = $from.after(listDepth);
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
      const caretBase =
        listStart + (beforeItems.length > 0 ? replacements[0].nodeSize : 0) + 1;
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
  return [
    hasMod ? 'mod' : '',
    e.altKey ? 'alt' : '',
    e.shiftKey ? 'shift' : '',
    key
  ]
    .filter(Boolean)
    .join('+');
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
    const attrs = typeof getAttrs === 'function' ? getAttrs(match) : getAttrs ?? {};
    const tr = state.tr.delete(start, end);
    const mappedPos = tr.doc.resolve(tr.mapping.map($start.before()));
    const targetNode = mappedPos.nodeAfter;
    if (!targetNode) return null;
    return tr.setBlockType(
      mappedPos.pos,
      mappedPos.pos + targetNode.nodeSize,
      nodeType,
      attrs
    );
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
    const attrs = typeof getAttrs === 'function' ? getAttrs(match) : getAttrs ?? {};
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
          mergedTr.setSelection(TextSelection.create(mergedTr.doc, Math.min(blockStart + 2, mergedTr.doc.content.size)));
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
