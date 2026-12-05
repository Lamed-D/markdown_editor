/**
 * @fileoverview Self-implemented immutable document tree, schema, node, mark, and
 * position resolution model for the Markdown editor.
 *
 * Built on an immutable block tree architecture:
 * - Every document is an immutable tree of {@link DocNode} instances.
 * - Positions are integer offsets into the flattened tree token stream:
 *   each non-text, non-leaf node occupies `1 + content.size + 1` (open + inner + close),
 *   leaf/atom nodes occupy `1`, and text nodes occupy `text.length`.
 */

/** Array tuple describing a DOM element `[tag, attrs?, ...children]` where `0` marks the content hole. */
export type DOMOutputSpec = string | HTMLElement | readonly [string, ...Array<unknown>];

/** Attribute definition on a node or mark type. */
export interface AttributeSpec {
  default?: unknown;
}

/** DOM parsing rule used when reading HTML or clipboard content. */
export interface ParseRule {
  tag?: string;
  style?: string;
  attrs?: Record<string, unknown>;
  preserveWhitespace?: 'full' | boolean;
  getAttrs?: (dom: HTMLElement | string) => Record<string, unknown> | null | false;
  clearMark?: (mark: Mark) => boolean;
}

/** Schema specification for a document node type. */
export interface NodeSpec {
  content?: string;
  marks?: string;
  group?: string;
  inline?: boolean;
  atom?: boolean;
  code?: boolean;
  selectable?: boolean;
  draggable?: boolean;
  defining?: boolean;
  isolating?: boolean;
  attrs?: Record<string, AttributeSpec>;
  parseDOM?: ParseRule[];
  toDOM?: (node: DocNode) => DOMOutputSpec;
  tableRole?: string;
}

/** Schema specification for an inline mark type. */
export interface MarkSpec {
  attrs?: Record<string, AttributeSpec>;
  inclusive?: boolean;
  excludes?: string;
  group?: string;
  parseDOM?: ParseRule[];
  toDOM?: (mark: Mark, inline: boolean) => DOMOutputSpec;
}

/** Schema configuration object. */
export interface SchemaSpec {
  nodes: Record<string, NodeSpec>;
  marks?: Record<string, MarkSpec>;
  topNode?: string;
}

export type Attrs = Record<string, unknown>;

/**
 * Normalizes raw attributes against a schema attribute specification map.
 */
function computeAttrs(spec: Record<string, AttributeSpec> | undefined, raw?: Attrs | null): Attrs {
  const out: Attrs = {};
  if (spec) {
    for (const [key, def] of Object.entries(spec)) {
      if (raw && key in raw && raw[key] !== undefined) {
        out[key] = raw[key];
      } else {
        out[key] = def.default !== undefined ? def.default : null;
      }
    }
  }
  if (raw) {
    for (const [key, val] of Object.entries(raw)) {
      if (!(key in out) && val !== undefined) {
        out[key] = val;
      }
    }
  }
  return out;
}

function shallowAttrsEqual(a: Attrs, b: Attrs): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

/**
 * Immutable inline formatting annotation (e.g. `strong`, `em`, `link`, `code`).
 */
export class Mark {
  readonly type: MarkType;
  readonly attrs: Attrs;

  static readonly none: readonly Mark[] = [];

  constructor(type: MarkType, attrs: Attrs) {
    this.type = type;
    this.attrs = attrs;
  }

  /** Checks structural equality with another mark. */
  eq(other: Mark): boolean {
    return this === other || (this.type === other.type && shallowAttrsEqual(this.attrs, other.attrs));
  }

  /** Returns true if an equal mark exists in the given array. */
  isInSet(set: readonly Mark[]): boolean {
    for (const m of set) {
      if (this.eq(m)) return true;
    }
    return false;
  }

  /** Returns a new mark array with this mark added, respecting `excludes`. */
  addToSet(set: readonly Mark[]): readonly Mark[] {
    let copy: Mark[] | undefined;
    let placed = false;
    for (let i = 0; i < set.length; i++) {
      const other = set[i];
      if (this.eq(other)) return set;
      const exclThis = this.type.excludes(other.type);
      const exclOther = other.type.excludes(this.type);
      if (exclThis || exclOther) {
        if (!copy) copy = set.slice(0, i);
        if (exclOther && !exclThis) return set;
      } else {
        if (!placed && other.type.rank > this.type.rank) {
          if (!copy) copy = set.slice(0, i);
          copy.push(this);
          placed = true;
        }
        if (copy) copy.push(other);
      }
    }
    if (!copy) copy = set.slice();
    if (!placed) copy.push(this);
    return copy;
  }

  /** Returns a new mark array with this mark removed. */
  removeFromSet(set: readonly Mark[]): readonly Mark[] {
    for (let i = 0; i < set.length; i++) {
      if (this.eq(set[i])) {
        return set.slice(0, i).concat(set.slice(i + 1));
      }
    }
    return set;
  }

  /** Checks whether two mark sets contain identical marks in identical order. */
  static sameSet(a: readonly Mark[], b: readonly Mark[]): boolean {
    if (a === b) return true;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!a[i].eq(b[i])) return false;
    }
    return true;
  }

  /** Normalizes a mark array or single mark into a sorted deduplicated array. */
  static setFrom(marks?: Mark | readonly Mark[] | null): readonly Mark[] {
    if (!marks) return Mark.none;
    if (Array.isArray(marks)) {
      if (marks.length === 0) return Mark.none;
      let result: readonly Mark[] = Mark.none;
      for (const m of marks) result = m.addToSet(result);
      return result;
    }
    return [marks as Mark];
  }
}

/**
 * Schema descriptor and factory for a mark type.
 */
export class MarkType {
  readonly name: string;
  readonly schema: Schema;
  readonly spec: MarkSpec;
  readonly rank: number;
  private excludedNames: Set<string> | null = null;
  private excludeAll = false;

  constructor(name: string, rank: number, schema: Schema, spec: MarkSpec) {
    this.name = name;
    this.rank = rank;
    this.schema = schema;
    this.spec = spec;
    if (spec.excludes === '_') {
      this.excludeAll = true;
    } else if (spec.excludes) {
      this.excludedNames = new Set(spec.excludes.split(/\s+/).filter(Boolean));
    } else {
      this.excludedNames = new Set([name]);
    }
  }

  /** Creates a Mark instance of this type with normalized attributes. */
  create(attrs?: Attrs | null): Mark {
    return new Mark(this, computeAttrs(this.spec.attrs, attrs));
  }

  /** Finds an instance of this mark type inside a mark array. */
  isInSet(set: readonly Mark[]): Mark | undefined {
    return set.find((m) => m.type === this);
  }

  /** Removes all marks of this type from a mark array. */
  removeFromSet(set: readonly Mark[]): readonly Mark[] {
    return set.filter((m) => m.type !== this);
  }

  /** Returns true if this mark excludes `other` mark type. */
  excludes(other: MarkType): boolean {
    if (this.excludeAll) return true;
    return this.excludedNames ? this.excludedNames.has(other.name) : false;
  }

  get inclusive(): boolean {
    return this.spec.inclusive !== false;
  }
}

/**
 * Immutable ordered sequence of child {@link DocNode}s.
 * Automatically coalesces adjacent text nodes that share identical mark sets.
 */
export class Fragment {
  readonly content: readonly DocNode[];
  readonly size: number;

  static readonly empty = new Fragment([], 0);

  constructor(content: readonly DocNode[], size?: number) {
    this.content = content;
    if (size !== undefined) {
      this.size = size;
    } else {
      let total = 0;
      for (const child of content) total += child.nodeSize;
      this.size = total;
    }
  }

  get childCount(): number {
    return this.content.length;
  }

  get firstChild(): DocNode | null {
    return this.content.length > 0 ? this.content[0] : null;
  }

  get lastChild(): DocNode | null {
    return this.content.length > 0 ? this.content[this.content.length - 1] : null;
  }

  child(index: number): DocNode {
    const node = this.content[index];
    if (!node) throw new RangeError(`Child index ${index} out of range (0..${this.content.length - 1})`);
    return node;
  }

  maybeChild(index: number): DocNode | null {
    return this.content[index] ?? null;
  }

  forEach(f: (node: DocNode, offset: number, index: number) => void): void {
    let offset = 0;
    for (let i = 0; i < this.content.length; i++) {
      const child = this.content[i];
      f(child, offset, i);
      offset += child.nodeSize;
    }
  }

  /** Finds the child index and local offset at `pos`. */
  findIndex(pos: number): { index: number; offset: number } {
    if (pos <= 0) return { index: 0, offset: 0 };
    if (pos >= this.size) return { index: this.content.length, offset: this.size };
    let offset = 0;
    for (let i = 0; i < this.content.length; i++) {
      const end = offset + this.content[i].nodeSize;
      if (end > pos) return { index: i, offset };
      offset = end;
    }
    return { index: this.content.length, offset: this.size };
  }

  /** Returns a sliced sub-fragment between `from` and `to` local offsets. */
  cut(from: number, to = this.size): Fragment {
    if (from === 0 && to === this.size) return this;
    if (from >= to) return Fragment.empty;
    const out: DocNode[] = [];
    let pos = 0;
    for (let i = 0; i < this.content.length; i++) {
      const child = this.content[i];
      const end = pos + child.nodeSize;
      if (end > from && pos < to) {
        if (pos >= from && end <= to) {
          out.push(child);
        } else if (child.isText) {
          out.push(child.cut(Math.max(0, from - pos), Math.min(child.nodeSize, to - pos)));
        } else if (!child.isLeaf) {
          const innerFrom = Math.max(0, from - pos - 1);
          const innerTo = Math.min(child.content.size, to - pos - 1);
          out.push(child.copy(child.content.cut(innerFrom, innerTo)));
        }
      }
      pos = end;
      if (pos >= to) break;
    }
    return Fragment.fromArray(out);
  }

  /** Appends another fragment, merging adjacent text nodes with identical marks. */
  append(other: Fragment): Fragment {
    if (other.size === 0) return this;
    if (this.size === 0) return other;
    return Fragment.fromArray([...this.content, ...other.content]);
  }

  /** Replaces a child at `index` with a new node. */
  replaceChild(index: number, node: DocNode): Fragment {
    const next = this.content.slice();
    next[index] = node;
    return Fragment.fromArray(next);
  }

  eq(other: Fragment): boolean {
    if (this === other) return true;
    if (this.content.length !== other.content.length || this.size !== other.size) return false;
    for (let i = 0; i < this.content.length; i++) {
      if (!this.content[i].eq(other.content[i])) return false;
    }
    return true;
  }

  textBetween(from: number, to: number, blockSep = '', leafText?: string | ((node: DocNode) => string)): string {
    let out = '';
    let separated = true;
    this.nodesBetween(from, to, (node, pos) => {
      if (node.isText) {
        const start = Math.max(from, pos) - pos;
        const end = Math.min(to, pos + node.nodeSize) - pos;
        out += (node.text ?? '').slice(start, end);
        separated = false;
      } else if (node.isLeaf) {
        if (leafText) {
          out += typeof leafText === 'function' ? leafText(node) : leafText;
        } else if (node.type.name === 'hard_break') {
          out += '\n';
        }
        separated = false;
      } else if (!node.isInline && blockSep && !separated) {
        out += blockSep;
        separated = true;
      }
      return true;
    });
    return out;
  }

  nodesBetween(
    from: number,
    to: number,
    f: (node: DocNode, pos: number, parent: DocNode | null, index: number) => boolean | void,
    nodeStart = 0,
    parent: DocNode | null = null
  ): void {
    let pos = 0;
    for (let i = 0; i < this.content.length; i++) {
      const child = this.content[i];
      const end = pos + child.nodeSize;
      if (end > from && pos < to) {
        const enter = f(child, nodeStart + pos, parent, i);
        if (enter !== false && child.content.size > 0) {
          child.content.nodesBetween(
            Math.max(0, from - pos - 1),
            Math.min(child.content.size, to - pos - 1),
            f,
            nodeStart + pos + 1,
            child
          );
        }
      }
      pos = end;
      if (pos >= to) break;
    }
  }

  static from(nodes?: Fragment | DocNode | readonly DocNode[] | null): Fragment {
    if (!nodes) return Fragment.empty;
    if (nodes instanceof Fragment) return nodes;
    if (Array.isArray(nodes)) return Fragment.fromArray(nodes);
    return Fragment.fromArray([nodes as DocNode]);
  }

  static fromArray(nodes: readonly DocNode[]): Fragment {
    if (nodes.length === 0) return Fragment.empty;
    const merged: DocNode[] = [];
    let size = 0;
    for (const node of nodes) {
      if (node.isText && (!node.text || node.text.length === 0)) continue;
      const prev = merged[merged.length - 1];
      if (prev && prev.isText && node.isText && Mark.sameSet(prev.marks, node.marks)) {
        const combined = prev.type.schema.text((prev.text ?? '') + (node.text ?? ''), prev.marks);
        merged[merged.length - 1] = combined;
        size += node.nodeSize;
      } else {
        merged.push(node);
        size += node.nodeSize;
      }
    }
    return merged.length === 0 ? Fragment.empty : new Fragment(merged, size);
  }
}

/**
 * Schema descriptor and factory for a document node type.
 */
export class NodeType {
  readonly name: string;
  readonly schema: Schema;
  readonly spec: NodeSpec;
  readonly isBlock: boolean;
  readonly isInline: boolean;
  readonly isText: boolean;
  readonly isAtom: boolean;
  readonly isLeaf: boolean;
  readonly isTextblock: boolean;
  readonly groups: Set<string>;
  private defaultContentType: NodeType | null = null;

  constructor(name: string, schema: Schema, spec: NodeSpec) {
    this.name = name;
    this.schema = schema;
    this.spec = spec;
    this.isText = name === 'text';
    this.isInline = Boolean(spec.inline) || this.isText;
    this.isBlock = !this.isInline;
    this.isAtom = Boolean(spec.atom) || this.isText;
    this.isLeaf = this.isAtom || !spec.content;
    this.isTextblock = this.isBlock && !this.isLeaf && this.allowsInlineContent();
    this.groups = new Set((spec.group ?? '').split(/\s+/).filter(Boolean));
  }

  private allowsInlineContent(): boolean {
    const c = this.spec.content ?? '';
    return c.includes('inline') || c.includes('text');
  }

  /** Creates a node of this type with normalized attributes and children. */
  create(
    attrs?: Attrs | null,
    content?: Fragment | DocNode | readonly DocNode[] | null,
    marks?: readonly Mark[]
  ): DocNode {
    if (this.isText) {
      throw new Error('Use schema.text() to create text nodes');
    }
    const frag = this.isLeaf ? Fragment.empty : Fragment.from(content);
    return new DocNode(this, computeAttrs(this.spec.attrs, attrs), frag, Mark.setFrom(marks));
  }

  /** Creates a node and fills mandatory minimum child nodes (e.g. empty paragraph inside doc). */
  createAndFill(
    attrs?: Attrs | null,
    content?: Fragment | DocNode | readonly DocNode[] | null,
    marks?: readonly Mark[]
  ): DocNode | null {
    const frag = Fragment.from(content);
    if (frag.size > 0 || this.isLeaf || this.allowsEmpty()) {
      return this.create(attrs, frag, marks);
    }
    const childType = this.resolveDefaultChildType();
    if (!childType) return this.create(attrs, frag, marks);
    const child = childType.createAndFill();
    return child ? this.create(attrs, child, marks) : this.create(attrs, frag, marks);
  }

  /** Returns true if a zero-child fragment satisfies the content expression. */
  allowsEmpty(): boolean {
    const c = (this.spec.content ?? '').trim();
    if (!c) return true;
    return c.endsWith('*');
  }

  /** Resolves the first required child node type for empty node initialization. */
  resolveDefaultChildType(): NodeType | null {
    if (this.defaultContentType) return this.defaultContentType;
    const expr = (this.spec.content ?? '').trim();
    if (!expr) return null;
    const firstToken = expr.split(/\s+/)[0].replace(/[*+?()]/g, '');
    if (firstToken === 'block') {
      this.defaultContentType = this.schema.nodes.paragraph ?? null;
    } else if (firstToken === 'inline' || firstToken === 'text') {
      return null;
    } else {
      this.defaultContentType = this.schema.nodes[firstToken] ?? null;
    }
    return this.defaultContentType;
  }

  /** Checks whether `node` can be a direct child of this node type. */
  canContain(node: DocNode): boolean {
    const expr = this.spec.content ?? '';
    if (!expr) return false;
    if (node.type.name === 'text' && (expr.includes('inline') || expr.includes('text'))) return true;
    for (const g of node.type.groups) {
      if (expr.includes(g)) return true;
    }
    return expr.split(/[\s|*+?()]+/).includes(node.type.name);
  }

  get whitespace(): 'pre' | 'normal' {
    return this.spec.code ? 'pre' : 'normal';
  }
}

/**
 * Immutable document node (block, inline leaf, or text run).
 */
export class DocNode {
  readonly type: NodeType;
  readonly attrs: Attrs;
  readonly content: Fragment;
  readonly marks: readonly Mark[];
  readonly text: string | undefined;

  constructor(type: NodeType, attrs: Attrs, content: Fragment, marks: readonly Mark[] = Mark.none, text?: string) {
    this.type = type;
    this.attrs = attrs;
    this.content = content;
    this.marks = marks;
    this.text = text;
  }

  get nodeSize(): number {
    if (this.isText) return this.text?.length ?? 0;
    if (this.type.isLeaf) return 1;
    return 2 + this.content.size;
  }

  get childCount(): number {
    return this.content.childCount;
  }

  get firstChild(): DocNode | null {
    return this.content.firstChild;
  }

  get lastChild(): DocNode | null {
    return this.content.lastChild;
  }

  get isText(): boolean {
    return this.type.isText;
  }

  get isBlock(): boolean {
    return this.type.isBlock;
  }

  get isInline(): boolean {
    return this.type.isInline;
  }

  get isAtom(): boolean {
    return this.type.isAtom;
  }

  get isLeaf(): boolean {
    return this.type.isLeaf;
  }

  get isTextblock(): boolean {
    return this.type.isTextblock;
  }

  get textContent(): string {
    if (this.isText) return this.text ?? '';
    let out = '';
    this.content.forEach((child) => {
      out += child.textContent;
    });
    return out;
  }

  child(index: number): DocNode {
    return this.content.child(index);
  }

  maybeChild(index: number): DocNode | null {
    return this.content.maybeChild(index);
  }

  forEach(f: (node: DocNode, offset: number, index: number) => void): void {
    this.content.forEach(f);
  }

  descendants(f: (node: DocNode, pos: number, parent: DocNode | null, index: number) => boolean | void): void {
    this.nodesBetween(0, this.content.size, f);
  }

  nodesBetween(
    from: number,
    to: number,
    f: (node: DocNode, pos: number, parent: DocNode | null, index: number) => boolean | void
  ): void {
    this.content.nodesBetween(from, to, f, 0, this);
  }

  textBetween(from: number, to: number, blockSep = '', leafText?: string | ((node: DocNode) => string)): string {
    return this.content.textBetween(from, to, blockSep, leafText);
  }

  /** Resolves an integer document offset into a structural {@link ResolvedPos}. */
  resolve(pos: number): ResolvedPos {
    return ResolvedPos.resolve(this, pos);
  }

  /** Returns a copy of this node with new child content. */
  copy(content: Fragment = this.content): DocNode {
    if (content === this.content) return this;
    return new DocNode(this.type, this.attrs, content, this.marks, this.text);
  }

  /** Returns a copy of this node with updated marks. */
  mark(marks: readonly Mark[]): DocNode {
    if (Mark.sameSet(marks, this.marks)) return this;
    return new DocNode(this.type, this.attrs, this.content, marks, this.text);
  }

  /** Slices a text node or container node to `[from, to]`. */
  cut(from: number, to = this.isText ? this.nodeSize : this.content.size): DocNode {
    if (this.isText) {
      const sliced = (this.text ?? '').slice(from, to);
      return this.type.schema.text(sliced, this.marks);
    }
    return this.copy(this.content.cut(from, to));
  }

  eq(other: DocNode): boolean {
    if (this === other) return true;
    return (
      this.type === other.type &&
      this.text === other.text &&
      shallowAttrsEqual(this.attrs, other.attrs) &&
      Mark.sameSet(this.marks, other.marks) &&
      this.content.eq(other.content)
    );
  }

  /** Recursively replaces content between `from` and `to` inside this node. */
  replace(from: number, to: number, replacement: Fragment): DocNode {
    if (this.isText || this.isLeaf) return this;
    const { index: startIdx, offset: startOff } = this.content.findIndex(from);
    const { index: endIdx, offset: endOff } = this.content.findIndex(to);

    if (
      startIdx === endIdx &&
      startIdx < this.childCount &&
      from > startOff &&
      to < startOff + this.child(startIdx).nodeSize &&
      !this.child(startIdx).isText &&
      !this.child(startIdx).isLeaf
    ) {
      const child = this.child(startIdx);
      const updated = child.replace(from - startOff - 1, to - startOff - 1, replacement);
      return this.copy(this.content.replaceChild(startIdx, updated));
    }

    const prefix = this.content.cut(0, from);
    const suffix = this.content.cut(endOff <= to ? to : to, this.content.size);
    return this.copy(prefix.append(replacement).append(suffix));
  }
}

/** Alias matching standard editor type naming. */
export type Node = DocNode;

interface PathEntry {
  node: DocNode;
  index: number;
  start: number;
}

/**
 * Resolved tree coordinates for a flat integer offset inside a document.
 */
export class ResolvedPos {
  readonly pos: number;
  readonly doc: DocNode;
  readonly path: readonly PathEntry[];
  readonly parentOffset: number;

  constructor(pos: number, doc: DocNode, path: readonly PathEntry[], parentOffset: number) {
    this.pos = pos;
    this.doc = doc;
    this.path = path;
    this.parentOffset = parentOffset;
  }

  get depth(): number {
    return this.path.length - 1;
  }

  get parent(): DocNode {
    return this.path[this.depth].node;
  }

  node(depth = this.depth): DocNode {
    return this.path[Math.max(0, Math.min(depth, this.depth))].node;
  }

  index(depth = this.depth): number {
    return this.path[Math.max(0, Math.min(depth, this.depth))].index;
  }

  start(depth = this.depth): number {
    const d = Math.max(0, Math.min(depth, this.depth));
    return this.path[d].start;
  }

  end(depth = this.depth): number {
    const d = Math.max(0, Math.min(depth, this.depth));
    return this.path[d].start + this.path[d].node.content.size;
  }

  before(depth = this.depth): number {
    const d = Math.max(1, Math.min(depth, this.depth));
    return this.path[d].start - 1;
  }

  after(depth = this.depth): number {
    const d = Math.max(1, Math.min(depth, this.depth));
    return this.path[d].start + this.path[d].node.content.size + 1;
  }

  /** Node immediately after this position in the parent, if at a node boundary. */
  get nodeAfter(): DocNode | null {
    const parent = this.parent;
    const { index, offset } = parent.content.findIndex(this.parentOffset);
    if (index >= parent.childCount) return null;
    const child = parent.child(index);
    if (offset === this.parentOffset) return child;
    return child.isText ? child.cut(this.parentOffset - offset) : null;
  }

  /** Node immediately before this position in the parent, if at a node boundary. */
  get nodeBefore(): DocNode | null {
    const parent = this.parent;
    const { index, offset } = parent.content.findIndex(this.parentOffset);
    if (this.parentOffset > offset) {
      const child = parent.child(index);
      return child.isText ? child.cut(0, this.parentOffset - offset) : null;
    }
    if (index === 0) return null;
    return parent.child(index - 1);
  }

  /** Active marks at this resolved position (from the character before, or after at start). */
  marks(): readonly Mark[] {
    const parent = this.parent;
    if (!parent.isTextblock) return Mark.none;
    const { index, offset } = parent.content.findIndex(this.parentOffset);
    if (this.parentOffset === 0) {
      const first = parent.maybeChild(0);
      return first && first.type.name !== 'text'
        ? Mark.none
        : first && first.marks.every((m) => m.type.inclusive)
          ? first.marks
          : Mark.none;
    }
    const inside = this.parentOffset > offset;
    const prev = inside ? parent.maybeChild(index) : parent.maybeChild(index - 1);
    if (!prev) return Mark.none;
    if (inside) return prev.marks;
    // At a node boundary a non-inclusive mark (link) continues only if the next node carries it too
    const next = parent.maybeChild(index);
    return prev.marks.filter((m) => m.type.inclusive || (next !== null && m.isInSet(next.marks)));
  }

  /** Resolves an integer position within `doc`, clamping safely to `[0, doc.content.size]`. */
  static resolve(doc: DocNode, pos: number): ResolvedPos {
    const clamped = Math.max(0, Math.min(pos, doc.content.size));
    const path: PathEntry[] = [];
    let cur = doc;
    let curStart = 0;
    let remaining = clamped;

    for (;;) {
      const { index, offset } = cur.content.findIndex(remaining);
      path.push({ node: cur, index, start: curStart });
      const child = cur.maybeChild(index);
      if (!child || child.isText || child.isLeaf || remaining === offset) {
        return new ResolvedPos(clamped, doc, path, remaining);
      }
      const childEnd = offset + child.nodeSize;
      if (remaining >= childEnd) {
        return new ResolvedPos(clamped, doc, path, remaining);
      }
      curStart += offset + 1;
      remaining -= offset + 1;
      cur = child;
    }
  }
}

/**
 * Document schema registry mapping node and mark names to their typed descriptors.
 */
export class Schema {
  readonly spec: SchemaSpec;
  readonly nodes: Record<string, NodeType>;
  readonly marks: Record<string, MarkType>;
  readonly topNodeType: NodeType;

  constructor(spec: SchemaSpec) {
    this.spec = spec;
    this.nodes = {};
    this.marks = {};

    for (const [name, nodeSpec] of Object.entries(spec.nodes)) {
      this.nodes[name] = new NodeType(name, this, nodeSpec);
    }

    let rank = 0;
    if (spec.marks) {
      for (const [name, markSpec] of Object.entries(spec.marks)) {
        this.marks[name] = new MarkType(name, rank++, this, markSpec);
      }
    }

    const topName = spec.topNode ?? 'doc';
    this.topNodeType = this.nodes[topName];
    if (!this.topNodeType) {
      throw new Error(`Missing topNode "${topName}" in schema`);
    }
  }

  /** Creates an inline text node with optional marks. */
  text(text: string, marks?: readonly Mark[] | null): DocNode {
    const textType = this.nodes.text;
    if (!textType) throw new Error('Schema has no "text" node type');
    return new DocNode(textType, {}, Fragment.empty, Mark.setFrom(marks), text);
  }
}
