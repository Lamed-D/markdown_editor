/**
 * @fileoverview Decoration primitives (`node`, `inline`, `widget`) used by plugins such as
 * `markerRevealPlugin` and `searchPlugin` to render transient UI markers without mutating the document model.
 */

import { DocNode } from './model';
import { Mapping } from './selection';

export interface WidgetDecorationSpec {
  /** `-1` places widget before text at `pos`, `1` places widget after text at `pos`. */
  side?: number;
  ignoreSelection?: boolean;
  key?: string;
}

export interface NodeDecorationAttrs {
  class?: string;
  [attr: string]: string | undefined;
}

export type DecorationKind = 'node' | 'inline' | 'widget';

/**
 * Visual overlay attached to a position or range in the editor DOM.
 */
export class Decoration {
  readonly from: number;
  readonly to: number;
  readonly kind: DecorationKind;
  readonly attrs?: NodeDecorationAttrs;
  readonly toDOM?: () => HTMLElement;
  readonly spec?: WidgetDecorationSpec;

  private constructor(
    from: number,
    to: number,
    kind: DecorationKind,
    attrs?: NodeDecorationAttrs,
    toDOM?: () => HTMLElement,
    spec?: WidgetDecorationSpec
  ) {
    this.from = from;
    this.to = to;
    this.kind = kind;
    this.attrs = attrs;
    this.toDOM = toDOM;
    this.spec = spec;
  }

  /** Adds attributes/classes to a block or leaf node spanning `[from, to]`. */
  static node(from: number, to: number, attrs: NodeDecorationAttrs): Decoration {
    return new Decoration(from, to, 'node', attrs);
  }

  /** Wraps or annotates inline text spanning `[from, to]`. */
  static inline(from: number, to: number, attrs: NodeDecorationAttrs): Decoration {
    return new Decoration(from, to, 'inline', attrs);
  }

  /** Inserts a synthetic non-model DOM widget (e.g. `.pm-md-meta` syntax marker) at `pos`. */
  static widget(pos: number, toDOM: () => HTMLElement, spec?: WidgetDecorationSpec): Decoration {
    return new Decoration(pos, pos, 'widget', undefined, toDOM, spec);
  }

  /** Remaps decoration coordinates across a transaction {@link Mapping}. */
  map(mapping: Mapping, docSize: number): Decoration | null {
    const assoc = this.kind === 'widget' ? (this.spec?.side ?? 1) : 1;
    const from = Math.max(0, Math.min(mapping.map(this.from, assoc), docSize));
    const to = this.kind === 'widget' ? from : Math.max(from, Math.min(mapping.map(this.to, 1), docSize));
    if (this.kind !== 'widget' && from >= to) return null;
    return new Decoration(from, to, this.kind, this.attrs, this.toDOM, this.spec);
  }
}

/**
 * Immutable collection of active {@link Decoration}s for an editor state.
 */
export class DecorationSet {
  private readonly items: readonly Decoration[];

  static readonly empty = new DecorationSet([]);

  private constructor(items: readonly Decoration[]) {
    this.items = items;
  }

  static create(_doc: DocNode, decorations: readonly Decoration[]): DecorationSet {
    if (decorations.length === 0) return DecorationSet.empty;
    const sorted = decorations.slice().sort((a, b) => {
      if (a.from !== b.from) return a.from - b.from;
      const sideA = a.spec?.side ?? 0;
      const sideB = b.spec?.side ?? 0;
      return sideA - sideB;
    });
    return new DecorationSet(sorted);
  }

  /** Returns all decorations overlapping `[start, end]`, or all decorations if omitted. */
  find(start?: number, end?: number): Decoration[] {
    if (start === undefined || end === undefined) return this.items.slice();
    return this.items.filter((d) => d.to >= start && d.from <= end);
  }

  /** Maps all decorations through `mapping` without recreating widgets (used during IME composition). */
  map(mapping: Mapping, doc: DocNode): DecorationSet {
    if (this.items.length === 0) return this;
    const mapped: Decoration[] = [];
    for (const d of this.items) {
      const m = d.map(mapping, doc.content.size);
      if (m) mapped.push(m);
    }
    return mapped.length === 0 ? DecorationSet.empty : new DecorationSet(mapped);
  }
}
