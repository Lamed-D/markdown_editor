/**
 * @fileoverview Selection models (`TextSelection`, `NodeSelection`) and position
 * mapping (`StepMap`, `Mapping`) for tracking cursor and range offsets across edits.
 */

import { DocNode, ResolvedPos } from './model';

/**
 * Single position-shift entry mapping offsets before a structural edit to offsets after.
 */
export class StepMap {
  /** Triple `[start, oldSize, newSize]` representing each contiguous replacement. */
  readonly ranges: readonly number[];

  static readonly empty = new StepMap([]);

  constructor(ranges: readonly number[]) {
    this.ranges = ranges;
  }

  /** Maps a document offset across this step map (`assoc`: `-1` left-bias, `1` right-bias). */
  map(pos: number, assoc = 1): number {
    let diff = 0;
    for (let i = 0; i < this.ranges.length; i += 3) {
      const start = this.ranges[i];
      const oldSize = this.ranges[i + 1];
      const newSize = this.ranges[i + 2];
      const oldEnd = start + oldSize;
      if (pos < start) break;
      if (pos <= oldEnd) {
        if (pos === start && oldSize > 0 && assoc < 0) return start + diff;
        if (pos === oldEnd && oldSize > 0 && assoc > 0) return start + diff + newSize;
        return start + diff + (assoc < 0 ? 0 : newSize);
      }
      diff += newSize - oldSize;
    }
    return pos + diff;
  }

  /** Returns the inverse map for undo operations. */
  invert(): StepMap {
    const inverted: number[] = [];
    let diff = 0;
    for (let i = 0; i < this.ranges.length; i += 3) {
      const start = this.ranges[i];
      const oldSize = this.ranges[i + 1];
      const newSize = this.ranges[i + 2];
      inverted.push(start + diff, newSize, oldSize);
      diff += newSize - oldSize;
    }
    return new StepMap(inverted);
  }
}

/**
 * Ordered pipeline of {@link StepMap}s accumulated across a {@link Transaction}.
 */
export class Mapping {
  readonly maps: StepMap[];

  constructor(maps: StepMap[] = []) {
    this.maps = maps;
  }

  appendMap(map: StepMap): void {
    this.maps.push(map);
  }

  map(pos: number, assoc = 1): number {
    let cur = pos;
    for (const m of this.maps) {
      cur = m.map(cur, assoc);
    }
    return cur;
  }
}

/**
 * Finds the nearest valid textblock cursor position around `$pos`.
 */
export function findNearestTextPos(doc: DocNode, pos: number, bias = 1): number {
  const clamped = Math.max(0, Math.min(pos, doc.content.size));
  const $pos = doc.resolve(clamped);
  if ($pos.parent.isTextblock) return clamped;

  let bestPos: number | null = null;
  let bestDist = Infinity;

  doc.descendants((node, nodePos) => {
    if (node.isTextblock) {
      const start = nodePos + 1;
      const end = nodePos + 1 + node.content.size;
      const candidate = clamped <= start ? start : clamped >= end ? end : clamped;
      const dist = Math.abs(candidate - clamped);
      const directionalPenalty = bias >= 0 ? (candidate < clamped ? 0.5 : 0) : candidate > clamped ? 0.5 : 0;
      if (dist + directionalPenalty < bestDist) {
        bestDist = dist + directionalPenalty;
        bestPos = candidate;
      }
      return false;
    }
    return true;
  });

  return bestPos ?? clamped;
}

/**
 * Base class for editor selections (`TextSelection` and `NodeSelection`).
 */
export abstract class Selection {
  readonly $anchor: ResolvedPos;
  readonly $head: ResolvedPos;
  readonly $from: ResolvedPos;
  readonly $to: ResolvedPos;

  constructor($anchor: ResolvedPos, $head: ResolvedPos) {
    this.$anchor = $anchor;
    this.$head = $head;
    if ($anchor.pos <= $head.pos) {
      this.$from = $anchor;
      this.$to = $head;
    } else {
      this.$from = $head;
      this.$to = $anchor;
    }
  }

  get anchor(): number {
    return this.$anchor.pos;
  }

  get head(): number {
    return this.$head.pos;
  }

  get from(): number {
    return this.$from.pos;
  }

  get to(): number {
    return this.$to.pos;
  }

  get empty(): boolean {
    return this.from === this.to;
  }

  abstract eq(other: Selection): boolean;
  abstract map(doc: DocNode, mapping: Mapping): Selection;

  /** Finds a valid selection nearest to `$pos` in direction `bias` (`1` forward, `-1` backward). */
  static near($pos: ResolvedPos, bias = 1): Selection {
    const pos = findNearestTextPos($pos.doc, $pos.pos, bias);
    const resolved = $pos.doc.resolve(pos);
    return new TextSelection(resolved, resolved);
  }

  static atStart(doc: DocNode): Selection {
    return Selection.near(doc.resolve(0), 1);
  }

  static atEnd(doc: DocNode): Selection {
    return Selection.near(doc.resolve(doc.content.size), -1);
  }
}

/**
 * Caret or range selection inside inline textblocks.
 */
export class TextSelection extends Selection {
  constructor($anchor: ResolvedPos, $head: ResolvedPos = $anchor) {
    super($anchor, $head);
  }

  eq(other: Selection): boolean {
    return other instanceof TextSelection && other.anchor === this.anchor && other.head === this.head;
  }

  map(doc: DocNode, mapping: Mapping): Selection {
    const anchor = findNearestTextPos(doc, mapping.map(this.anchor));
    const head = this.empty ? anchor : findNearestTextPos(doc, mapping.map(this.head));
    return TextSelection.create(doc, anchor, head);
  }

  static create(doc: DocNode, anchor: number, head = anchor): TextSelection {
    const safeAnchor = Math.max(0, Math.min(anchor, doc.content.size));
    const safeHead = Math.max(0, Math.min(head, doc.content.size));
    return new TextSelection(doc.resolve(safeAnchor), doc.resolve(safeHead));
  }

  static near($pos: ResolvedPos, bias = 1): Selection {
    return Selection.near($pos, bias);
  }
}

/**
 * Selection targeting a single atomic or block node (e.g. `image`, `inline_math`, `hr`).
 */
export class NodeSelection extends Selection {
  readonly node: DocNode;

  constructor($pos: ResolvedPos, node: DocNode) {
    const end = $pos.doc.resolve($pos.pos + node.nodeSize);
    super($pos, end);
    this.node = node;
  }

  eq(other: Selection): boolean {
    return other instanceof NodeSelection && other.from === this.from;
  }

  map(doc: DocNode, mapping: Mapping): Selection {
    const mapped = mapping.map(this.from, 1);
    const $pos = doc.resolve(mapped);
    const after = $pos.nodeAfter;
    if (after && after.type === this.node.type) {
      return new NodeSelection($pos, after);
    }
    return Selection.near($pos, 1);
  }

  static create(doc: DocNode, pos: number): NodeSelection {
    const $pos = doc.resolve(pos);
    const node = $pos.nodeAfter;
    if (!node) {
      throw new RangeError(`No node at position ${pos} for NodeSelection`);
    }
    return new NodeSelection($pos, node);
  }
}
