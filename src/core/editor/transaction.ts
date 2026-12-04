/**
 * @fileoverview Immutable {@link Transaction} and reversible {@link Step} primitives
 * powering document mutations, history undo/redo, and plugin metadata signaling.
 */

import { Attrs, DocNode, Fragment, Mark, MarkType, NodeType } from './model';
import { Mapping, Selection, StepMap, TextSelection } from './selection';

/**
 * Reversible atomic document transformation unit.
 */
export interface Step {
  apply(doc: DocNode): DocNode;
  invert(doc: DocNode): Step;
  getMap(): StepMap;
}

/**
 * Replaces the slice `[from, to]` in the document with `slice`.
 */
export class ReplaceStep implements Step {
  readonly from: number;
  readonly to: number;
  readonly slice: Fragment;

  constructor(from: number, to: number, slice: Fragment) {
    this.from = from;
    this.to = to;
    this.slice = slice;
  }

  apply(doc: DocNode): DocNode {
    const $from = doc.resolve(this.from);
    const $to = doc.resolve(this.to);
    if ($from.parent === $to.parent && $from.depth > 0 && !$from.parent.isText && !$from.parent.isLeaf) {
      return replaceInsideSameParent(doc, this.from, this.to, this.slice);
    }
    return replaceAcrossBlocks(doc, this.from, this.to, this.slice);
  }

  invert(doc: DocNode): Step {
    const $from = doc.resolve(this.from);
    const $to = doc.resolve(this.to);
    if ($from.parent === $to.parent) {
      const removed = sliceDocRange(doc, this.from, this.to);
      return new ReplaceStep(this.from, this.from + this.slice.size, removed);
    }
    // A replace across blocks joins them, so re-inserting the removed slice at one point cannot
    // rebuild them: put back every original child of the shared ancestor that the range touched.
    const range = coveringRange(doc, this.from, this.to);
    const grown = this.apply(doc).content.size - doc.content.size;
    return new ReplaceStep(range.from, range.to + grown, range.content);
  }

  getMap(): StepMap {
    return new StepMap([this.from, this.to - this.from, this.slice.size]);
  }
}

/**
 * Applies an inline {@link Mark} to all inline nodes within `[from, to]`.
 */
export class AddMarkStep implements Step {
  readonly from: number;
  readonly to: number;
  readonly mark: Mark;

  constructor(from: number, to: number, mark: Mark) {
    this.from = from;
    this.to = to;
    this.mark = mark;
  }

  apply(doc: DocNode): DocNode {
    return mapInlineMarksInRange(doc, this.from, this.to, (node) =>
      node.isInline && node.type.name === 'text' ? node.mark(this.mark.addToSet(node.marks)) : node
    );
  }

  invert(doc: DocNode): Step {
    // Removing the mark from the whole range would also strip it where it was already set
    return RestoreRangeStep.before(doc, this.from, this.to);
  }

  getMap(): StepMap {
    return StepMap.empty;
  }
}

/**
 * Removes a {@link Mark} or {@link MarkType} from all inline nodes within `[from, to]`.
 */
export class RemoveMarkStep implements Step {
  readonly from: number;
  readonly to: number;
  readonly mark: Mark | MarkType;

  constructor(from: number, to: number, mark: Mark | MarkType) {
    this.from = from;
    this.to = to;
    this.mark = mark;
  }

  apply(doc: DocNode): DocNode {
    return mapInlineMarksInRange(doc, this.from, this.to, (node) => {
      if (!node.isInline) return node;
      const nextMarks =
        this.mark instanceof MarkType
          ? this.mark.removeFromSet(node.marks)
          : this.mark.removeFromSet(node.marks);
      return node.mark(nextMarks);
    });
  }

  invert(doc: DocNode): Step {
    // Re-adding cannot know which parts carried the mark (or its attrs, for a MarkType)
    return RestoreRangeStep.before(doc, this.from, this.to);
  }

  getMap(): StepMap {
    return StepMap.empty;
  }
}

/**
 * Puts back the original nodes of a range whose size is unchanged (the inverse of a mark step).
 */
export class RestoreRangeStep implements Step {
  readonly from: number;
  readonly to: number;
  readonly content: Fragment;

  constructor(from: number, to: number, content: Fragment) {
    this.from = from;
    this.to = to;
    this.content = content;
  }

  /** Captures what `[from, to]` holds in `doc`, widened to whole blocks when it spans several. */
  static before(doc: DocNode, from: number, to: number): RestoreRangeStep {
    const range = coveringRange(doc, from, to);
    return new RestoreRangeStep(range.from, range.to, range.content);
  }

  apply(doc: DocNode): DocNode {
    return new ReplaceStep(this.from, this.to, this.content).apply(doc);
  }

  invert(doc: DocNode): Step {
    return RestoreRangeStep.before(doc, this.from, this.to);
  }

  getMap(): StepMap {
    return StepMap.empty;
  }
}

/**
 * Updates node type, attributes, or marks on the node starting at `pos`.
 */
export class SetNodeMarkupStep implements Step {
  readonly pos: number;
  readonly type: NodeType | null;
  readonly attrs: Attrs | null;
  readonly marks: readonly Mark[] | null;

  constructor(pos: number, type: NodeType | null, attrs: Attrs | null, marks: readonly Mark[] | null) {
    this.pos = pos;
    this.type = type;
    this.attrs = attrs;
    this.marks = marks;
  }

  apply(doc: DocNode): DocNode {
    return updateNodeAtPos(doc, this.pos, (target) => {
      const nextType = this.type ?? target.type;
      const nextAttrs = this.attrs ?? target.attrs;
      const nextMarks = this.marks ?? target.marks;
      if (target.isText) {
        return nextType.schema.text(target.text ?? '', nextMarks);
      }
      return nextType.create(nextAttrs, target.content, nextMarks);
    });
  }

  invert(doc: DocNode): Step {
    const $pos = doc.resolve(this.pos);
    const node = $pos.nodeAfter;
    if (!node) return this;
    return new SetNodeMarkupStep(this.pos, node.type, node.attrs, node.marks);
  }

  getMap(): StepMap {
    return StepMap.empty;
  }
}

function replaceInsideSameParent(doc: DocNode, from: number, to: number, slice: Fragment): DocNode {
  const $from = doc.resolve(from);
  const blockPos = $from.before();
  const block = $from.parent;
  const localFrom = from - $from.start();
  const localTo = to - $from.start();

  const updatedBlock = block.copy(
    block.content.cut(0, localFrom).append(slice).append(block.content.cut(localTo))
  );
  return replaceNodeAtDepth(doc, $from, $from.depth, blockPos, updatedBlock);
}

function replaceNodeAtDepth(
  doc: DocNode,
  $pos: ReturnType<DocNode['resolve']>,
  depth: number,
  _nodePos: number,
  replacement: DocNode
): DocNode {
  if (depth === 0) return replacement;
  const parent = $pos.node(depth - 1);
  const idx = $pos.index(depth - 1);
  const updatedParent = parent.copy(parent.content.replaceChild(idx, replacement));
  return replaceNodeAtDepth(doc, $pos, depth - 1, 0, updatedParent);
}

function replaceAcrossBlocks(doc: DocNode, from: number, to: number, slice: Fragment): DocNode {
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);

  // Fast path: replacing whole top-level or nested sibling nodes at identical parent
  if ($from.parent === $to.parent && $from.depth === 0) {
    return doc.copy(
      doc.content.cut(0, from).append(slice).append(doc.content.cut(to))
    );
  }

  // Replacing inside a container where `from` and `to` span two textblocks in the same container
  const sharedDepth = findSharedDepth($from, $to);
  const container = $from.node(sharedDepth);
  const cStart = $from.start(sharedDepth);
  const localFrom = from - cStart;
  const localTo = to - cStart;

  const beforeFrag = container.content.cut(0, localFrom);
  const afterFrag = container.content.cut(localTo);

  // Merge trailing textblock content into leading textblock when joining two textblocks; an
  // inline slice (typed or pasted text) goes between them, never bare into the container
  const inlineSlice = slice.content.every((n) => n.isInline);
  if (
    inlineSlice &&
    beforeFrag.lastChild &&
    afterFrag.firstChild &&
    beforeFrag.lastChild.isTextblock &&
    afterFrag.firstChild.isTextblock
  ) {
    const mergedBlock = beforeFrag.lastChild.copy(
      beforeFrag.lastChild.content.append(slice).append(afterFrag.firstChild.content)
    );
    const prefix = Fragment.fromArray(beforeFrag.content.slice(0, -1));
    const suffix = Fragment.fromArray(afterFrag.content.slice(1));
    const newContainer = container.copy(prefix.append(Fragment.from(mergedBlock)).append(suffix));
    return replaceNodeAtDepth(doc, $from, sharedDepth, 0, newContainer);
  }

  // Same join when the two textblocks sit at different depths or in different wrappers (list items)
  if (
    inlineSlice &&
    $from.depth > sharedDepth &&
    $to.depth > sharedDepth &&
    $from.parent.isTextblock &&
    $to.parent.isTextblock &&
    !crossesIsolating($from, sharedDepth) &&
    !crossesIsolating($to, sharedDepth)
  ) {
    const joined = joinTextblocksAcrossDepths($from, $to, sharedDepth, slice);
    return replaceNodeAtDepth(doc, $from, sharedDepth, 0, container.copy(joined));
  }

  // No join possible (table cells): keep the inline slice inside the textblock at either end
  if (inlineSlice && slice.size > 0) {
    if ($from.parent.isTextblock) {
      const inserted = replaceInsideSameParent(doc, from, from, slice);
      return replaceAcrossBlocks(inserted, from + slice.size, to + slice.size, Fragment.empty);
    }
    if ($to.parent.isTextblock) {
      return replaceAcrossBlocks(replaceInsideSameParent(doc, to, to, slice), from, to, Fragment.empty);
    }
  }

  const newContainer = container.copy(beforeFrag.append(slice).append(afterFrag));
  return replaceNodeAtDepth(doc, $from, sharedDepth, 0, newContainer);
}

function findSharedDepth(a: ReturnType<DocNode['resolve']>, b: ReturnType<DocNode['resolve']>): number {
  const max = Math.min(a.depth, b.depth);
  for (let d = max; d >= 0; d--) {
    if (a.node(d) === b.node(d)) return d;
  }
  return 0;
}

/** True when a node between `depth` (exclusive) and the position's textblock is `isolating`. */
function crossesIsolating($pos: ReturnType<DocNode['resolve']>, depth: number): boolean {
  for (let d = $pos.depth; d > depth; d--) {
    if ($pos.node(d).type.spec.isolating) return true;
  }
  return false;
}

/**
 * New children of the node at `depth` after deleting `$from..$to`: the textblock of `$to` is
 * merged into the textblock of `$from` (with `slice` in between). What remains of each ancestor
 * of `$to` moves into the ancestor of `$from` at the same depth when the types match, and
 * otherwise stays behind as a trimmed copy.
 */
function joinTextblocksAcrossDepths(
  $from: ReturnType<DocNode['resolve']>,
  $to: ReturnType<DocNode['resolve']>,
  depth: number,
  slice: Fragment
): Fragment {
  const extra: DocNode[][] = [];
  let carry: DocNode[] = [];
  for (let d = $to.depth - 1; d > depth; d--) {
    const right = $to.node(d);
    const pending = [...carry, ...right.content.content.slice($to.index(d) + 1)];
    if (d < $from.depth && $from.node(d).type === right.type) {
      extra[d] = pending;
      carry = [];
    } else {
      carry = pending.length > 0 ? [right.copy(Fragment.fromArray(pending))] : [];
    }
  }

  let node = $from.parent.copy(
    $from.parent.content
      .cut(0, $from.parentOffset)
      .append(slice)
      .append($to.parent.content.cut($to.parentOffset))
  );
  for (let d = $from.depth - 1; d > depth; d--) {
    const left = $from.node(d);
    node = left.copy(
      Fragment.fromArray([...left.content.content.slice(0, $from.index(d)), node, ...(extra[d] ?? [])])
    );
  }

  const siblings = $from.node(depth).content.content;
  return Fragment.fromArray([
    ...siblings.slice(0, $from.index(depth)),
    node,
    ...carry,
    ...siblings.slice($to.index(depth) + 1)
  ]);
}

/**
 * Widens `[from, to]` to whole children of the deepest node containing both ends, so that the
 * returned content can replace the range without leaving half-open nodes.
 */
function coveringRange(doc: DocNode, from: number, to: number): { from: number; to: number; content: Fragment } {
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  const d = findSharedDepth($from, $to);
  const start = $from.depth > d ? $from.before(d + 1) : from;
  const end = $to.depth > d ? $to.after(d + 1) : to;
  const cStart = $from.start(d);
  return { from: start, to: end, content: $from.node(d).content.cut(start - cStart, end - cStart) };
}

function sliceDocRange(doc: DocNode, from: number, to: number): Fragment {
  if (from >= to) return Fragment.empty;
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  if ($from.parent === $to.parent) {
    return $from.parent.content.cut(from - $from.start(), to - $from.start());
  }
  const d = findSharedDepth($from, $to);
  const cStart = $from.start(d);
  return $from.node(d).content.cut(from - cStart, to - cStart);
}

function mapInlineMarksInRange(
  node: DocNode,
  from: number,
  to: number,
  fn: (n: DocNode) => DocNode,
  offset = 0
): DocNode {
  if (node.isText) {
    const start = Math.max(0, from - offset);
    const end = Math.min(node.nodeSize, to - offset);
    if (start >= end) return node;
    const updated = fn(node);
    if (start === 0 && end === node.nodeSize) return updated;
    return updated;
  }
  if (node.isLeaf) return node;

  const nextChildren: DocNode[] = [];
  let changed = false;
  let pos = offset + (offset === 0 && node.type.name === 'doc' ? 0 : 1);

  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    const childEnd = pos + child.nodeSize;
    if (childEnd > from && pos < to) {
      if (child.isText) {
        const s = Math.max(0, from - pos);
        const e = Math.min(child.nodeSize, to - pos);
        if (s > 0) nextChildren.push(child.cut(0, s));
        const mid = child.cut(s, e);
        const mappedMid = fn(mid);
        if (!mappedMid.eq(mid)) changed = true;
        nextChildren.push(mappedMid);
        if (e < child.nodeSize) nextChildren.push(child.cut(e));
        if (s > 0 || e < child.nodeSize) changed = true;
      } else {
        const mappedChild = mapInlineMarksInRange(child, from, to, fn, pos);
        if (mappedChild !== child) changed = true;
        nextChildren.push(mappedChild);
      }
    } else {
      nextChildren.push(child);
    }
    pos = childEnd;
  }

  return changed ? node.copy(Fragment.fromArray(nextChildren)) : node;
}

function updateNodeAtPos(
  node: DocNode,
  targetPos: number,
  fn: (n: DocNode) => DocNode,
  curPos = -1
): DocNode {
  if (curPos === targetPos) {
    return fn(node);
  }
  if (node.isLeaf || node.isText) return node;

  let pos = curPos < 0 ? 0 : curPos + 1;
  const children: DocNode[] = [];
  let changed = false;
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    const childEnd = pos + child.nodeSize;
    if (pos === targetPos) {
      children.push(fn(child));
      changed = true;
    } else if (targetPos > pos && targetPos < childEnd && !child.isLeaf && !child.isText) {
      const updated = updateNodeAtPos(child, targetPos, fn, pos);
      if (updated !== child) changed = true;
      children.push(updated);
    } else {
      children.push(child);
    }
    pos = childEnd;
  }
  return changed ? node.copy(Fragment.fromArray(children)) : node;
}

/**
 * Mutable builder representing an atomic state transition.
 * Records {@link Step}s, updates `doc` and `selection`, and carries plugin metadata.
 */
export class Transaction {
  doc: DocNode;
  selection: Selection;
  storedMarks: readonly Mark[] | null;
  readonly steps: Step[] = [];
  readonly docs: DocNode[] = [];
  readonly mapping = new Mapping();
  selectionSet = false;
  scrolledIntoView = false;
  private meta = new Map<string, unknown>();

  constructor(doc: DocNode, selection: Selection, storedMarks: readonly Mark[] | null = null) {
    this.doc = doc;
    this.selection = selection;
    this.storedMarks = storedMarks;
  }

  get docChanged(): boolean {
    return this.steps.length > 0;
  }

  /** Attaches metadata (used by plugins such as IME guard, search, and history). */
  setMeta(key: string | { key: string }, value: unknown): this {
    const k = typeof key === 'string' ? key : key.key;
    this.meta.set(k, value);
    return this;
  }

  getMeta(key: string | { key: string }): unknown {
    const k = typeof key === 'string' ? key : key.key;
    return this.meta.get(k);
  }

  /** Applies a reversible {@link Step}, advancing `doc`, `mapping`, and `selection`. */
  step(step: Step): this {
    const nextDoc = step.apply(this.doc);
    this.docs.push(this.doc);
    this.steps.push(step);
    const map = step.getMap();
    this.mapping.appendMap(map);
    this.doc = nextDoc;
    this.selection = this.selection.map(nextDoc, new Mapping([map]));
    return this;
  }

  setSelection(selection: Selection): this {
    this.selection = selection;
    this.selectionSet = true;
    this.storedMarks = null;
    return this;
  }

  setStoredMarks(marks: readonly Mark[] | null): this {
    this.storedMarks = marks;
    return this;
  }

  removeStoredMark(markOrType: Mark | MarkType): this {
    const current = this.storedMarks ?? this.selection.$from.marks();
    const next =
      markOrType instanceof MarkType
        ? markOrType.removeFromSet(current)
        : markOrType.removeFromSet(current);
    this.storedMarks = next;
    return this;
  }

  scrollIntoView(): this {
    this.scrolledIntoView = true;
    return this;
  }

  /** Inserts plain text (inheriting stored or surrounding marks) across `[from, to]`. */
  insertText(text: string, from?: number, to?: number): this {
    const start = from ?? this.selection.from;
    const end = to ?? (from !== undefined ? from : this.selection.to);
    if (!text && start === end) return this;
    const $from = this.doc.resolve(start);
    const marks = this.storedMarks ?? ($from.parent.isTextblock ? $from.marks() : Mark.none);
    const slice = text ? Fragment.from(this.doc.type.schema.text(text, marks)) : Fragment.empty;
    this.step(new ReplaceStep(start, end, slice));
    const caret = start + text.length;
    this.selection = TextSelection.create(this.doc, Math.min(caret, this.doc.content.size));
    this.selectionSet = true;
    return this;
  }

  /** Inserts node(s) or a fragment at `pos`. */
  insert(pos: number, content: DocNode | readonly DocNode[] | Fragment): this {
    return this.replaceWith(pos, pos, content);
  }

  /** Deletes `[from, to]`. */
  delete(from: number, to: number): this {
    return this.replaceWith(from, to, Fragment.empty);
  }

  /** Deletes the active selection if non-empty. */
  deleteSelection(): this {
    if (this.selection.empty) return this;
    return this.delete(this.selection.from, this.selection.to);
  }

  /** Replaces `[from, to]` with `content`. */
  replaceWith(from: number, to: number, content: DocNode | readonly DocNode[] | Fragment): this {
    const frag = Fragment.from(content);
    // Inserting a block inside an empty textblock replaces that empty textblock cleanly
    const $from = this.doc.resolve(from);
    if (
      from === to &&
      $from.depth > 0 &&
      $from.parent.isTextblock &&
      $from.parent.content.size === 0 &&
      frag.firstChild &&
      frag.firstChild.isBlock &&
      !$from.parent.type.canContain(frag.firstChild)
    ) {
      const bStart = $from.before();
      const bEnd = $from.after();
      const $bStart = this.doc.resolve(bStart);
      if ($bStart.parent.type.canContain(frag.firstChild)) {
        this.step(new ReplaceStep(bStart, bEnd, frag));
        return this;
      }
    }

    // Inserting a block when `from..to` is inside a non-empty textblock splits or inserts after
    if (frag.firstChild && frag.firstChild.isBlock && $from.depth > 0 && $from.parent.isTextblock) {
      const bEnd = $from.after();
      if (from !== to) {
        this.step(new ReplaceStep(from, to, Fragment.empty));
      }
      const mappedEnd = this.mapping.map(bEnd);
      this.step(new ReplaceStep(mappedEnd, mappedEnd, frag));
      const newPos = Math.min(mappedEnd + 1, this.doc.content.size);
      this.selection = Selection.near(this.doc.resolve(newPos), 1);
      this.selectionSet = true;
      return this;
    }

    this.step(new ReplaceStep(from, to, frag));
    return this;
  }

  /** Replaces the current selection with `node`. */
  replaceSelectionWith(node: DocNode, inheritMarks = true): this {
    const { from, to } = this.selection;
    if (node.isInline) {
      const marks = inheritMarks ? this.storedMarks ?? this.selection.$from.marks() : node.marks;
      const sizedNode = node.isText ? node.mark(marks) : node;
      this.step(new ReplaceStep(from, to, Fragment.from(sizedNode)));
      const nextCaret = Math.min(from + sizedNode.nodeSize, this.doc.content.size);
      this.selection = TextSelection.create(this.doc, nextCaret);
      this.selectionSet = true;
      return this;
    }

    const $from = this.doc.resolve(from);
    const $to = this.doc.resolve(to);
    if (
      $from.depth > 0 &&
      $from.parent === $to.parent &&
      $from.parent.isTextblock &&
      $from.parent.content.size === to - from
    ) {
      const blockStart = $from.before();
      const blockEnd = $from.after();
      this.step(new ReplaceStep(blockStart, blockEnd, Fragment.from(node)));
      const nextPos = Math.min(blockStart + 1, this.doc.content.size);
      this.selection = Selection.near(this.doc.resolve(nextPos), 1);
      this.selectionSet = true;
      return this;
    }

    return this.replaceWith(from, to, node);
  }

  addMark(from: number, to: number, mark: Mark): this {
    if (from >= to) return this;
    return this.step(new AddMarkStep(from, to, mark));
  }

  removeMark(from: number, to: number, mark: Mark | MarkType): this {
    if (from >= to) return this;
    return this.step(new RemoveMarkStep(from, to, mark));
  }

  /** Converts textblocks in `[from, to]` to `type` with optional `attrs`. */
  setBlockType(from: number, to: number, type: NodeType, attrs?: Attrs | null): this {
    const targets: Array<{ pos: number; node: DocNode }> = [];
    this.doc.nodesBetween(from, to, (node, pos) => {
      if (node.isBlock && (node.isTextblock || pos === from)) {
        targets.push({ pos, node });
        return false;
      }
      return true;
    });
    // Fallback if cursor is inside an empty textblock at `from === to`
    if (targets.length === 0) {
      const $pos = this.doc.resolve(from);
      if ($pos.depth > 0) {
        targets.push({ pos: $pos.before(), node: $pos.parent });
      }
    }
    for (let i = targets.length - 1; i >= 0; i--) {
      const t = targets[i];
      const nextNode = type.create(attrs ?? {}, t.node.type.isLeaf ? Fragment.empty : t.node.content);
      this.step(new ReplaceStep(t.pos, t.pos + t.node.nodeSize, Fragment.from(nextNode)));
    }
    return this;
  }

  /** Updates node type, attributes, or marks for the single node starting at `pos`. */
  setNodeMarkup(pos: number, type?: NodeType | null, attrs?: Attrs | null, marks?: readonly Mark[] | null): this {
    return this.step(new SetNodeMarkupStep(pos, type ?? null, attrs ?? null, marks ?? null));
  }
}
