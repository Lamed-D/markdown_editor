/**
 * @fileoverview Self-implemented {@link EditorView} DOM renderer, NodeView lifecycle manager,
 * Decoration reconciler, and Korean/CJK IME-safe input controller
 * (replaces `prosemirror-view`).
 */

import { Decoration } from './decoration';
import { DocNode, DOMOutputSpec, Fragment, Mark } from './model';
import { Selection, TextSelection } from './selection';
import { EditorProps, EditorState, PluginView } from './state';
import { Transaction } from './transaction';

/**
 * Custom DOM controller for specialized document nodes (`code_block`, `math_block`, `inline_math`, `image`, `toc`, `front_matter`).
 */
export interface NodeView {
  dom: HTMLElement;
  contentDOM?: HTMLElement | null;
  update?: (node: DocNode) => boolean;
  selectNode?: () => void;
  deselectNode?: () => void;
  stopEvent?: (event: Event) => boolean;
  ignoreMutation?: (mutation: MutationRecord) => boolean;
  destroy?: () => void;
}

export type NodeViewConstructor = (node: DocNode, view: EditorView, getPos: () => number | undefined) => NodeView;

export interface DirectEditorProps extends EditorProps {
  state: EditorState;
  dispatchTransaction?: (tr: Transaction) => void;
  nodeViews?: Record<string, NodeViewConstructor>;
}

interface MountedNodeViewRecord {
  pos: number;
  node: DocNode;
  nodeView: NodeView;
}

/**
 * Rendered DOM of one top-level block, kept so the block is not rebuilt while its node stays
 * the same object. Positions are relative to the block start, because the block moves when
 * text above it changes. Only blocks without node views and without decorations are kept.
 */
interface CachedBlock {
  dom: globalThis.Node;
  texts: Array<{ dom: Text; from: number; to: number }>;
  nodeDoms: Array<{ rel: number; dom: HTMLElement }>;
  holes: Array<{ rel: number; dom: HTMLElement }>;
}

/** Bookkeeping collected while one top-level block is rendered from scratch. */
interface BlockRecorder extends Omit<CachedBlock, 'dom'> {
  base: number;
  hasNodeView: boolean;
}

/** Identifies what a set of decorations draws, to tell whether a re-render would change anything. */
function decorationKey(decorations: readonly Decoration[]): string {
  let key = '';
  for (const d of decorations) {
    key += `${d.kind}:${d.from}:${d.to}:${d.attrs?.class ?? ''}:${d.spec?.side ?? ''}:${d.spec?.key ?? ''}|`;
  }
  return key;
}

/**
 * Renders an {@link EditorState} into a `contenteditable` DOM host, manages {@link NodeView}
 * instances, applies plugin {@link DecorationSet}s, and handles DOM/IME events cleanly.
 */
export class EditorView {
  readonly dom: HTMLElement;
  state: EditorState;
  props: DirectEditorProps;
  composing = false;
  isDestroyed = false;

  private pluginViews: PluginView[] = [];
  private nodeViews = new Map<HTMLElement, MountedNodeViewRecord>();
  private nodeDomByPos = new Map<number, HTMLElement>();
  private posByDom = new Map<globalThis.Node, number>();
  private textNodeRanges: Array<{ dom: Text; from: number; to: number }> = [];
  /** Text node → its model range (O(1) lookup for {@link posAtDOM}). */
  private textRangeByDom = new Map<globalThis.Node, { from: number; to: number }>();
  /** Content host element of each rendered non-leaf node, keyed by its content start (`pos + 1`). */
  private holeByPos = new Map<number, HTMLElement>();
  /** Reverse of {@link holeByPos}: content host element → content start. */
  private holeStartByDom = new Map<globalThis.Node, number>();
  private lastSelectedNodeView: NodeView | null = null;
  /** Reusable DOM of top-level blocks, by node. A list, because one node object can occur twice. */
  private blockCache = new Map<DocNode, CachedBlock[]>();
  /** Top-level elements whose DOM something other than this view changed since the last render. */
  private foreignDirty = new Set<globalThis.Node>();
  /** Set when children were added to or removed from the root behind the view's back. */
  private rootDirty = false;
  /** Top-level elements that contain a node view (they manage, and mutate, their own DOM). */
  private nodeViewBlockDoms = new Set<globalThis.Node>();
  private domObserver: MutationObserver | null = null;
  private renderedDecorationKey = '';
  private syncingDom = false;
  private composingBaseline: { blockPos: number; text: string } | null = null;
  private onDocSelectionChange: () => void;

  constructor(place: HTMLElement | null, props: DirectEditorProps) {
    this.props = props;
    this.state = props.state;
    // Commands receive `view.dispatch` detached (e.g. `undo(view.state, view.dispatch)`).
    this.dispatch = this.dispatch.bind(this);

    this.dom = document.createElement('div');
    this.dom.className = 'ProseMirror';
    this.dom.setAttribute('data-md-editor', 'true');
    this.dom.setAttribute('spellcheck', 'false');
    this.syncEditableAttr();

    if (place) {
      place.appendChild(this.dom);
    }

    for (const plugin of this.state.plugins) {
      if (plugin.spec.view) {
        this.pluginViews.push(plugin.spec.view(this));
      }
    }

    this.onDocSelectionChange = () => this.handleDocumentSelectionChange();
    this.bindEvents();
    if (typeof MutationObserver !== 'undefined') {
      // Lets the renderer keep DOM it built earlier and still notice when the browser (native
      // typing, IME, spellcheck) or anything else changed it.
      this.domObserver = new MutationObserver((records) => this.noteForeignMutations(records));
      this.domObserver.observe(this.dom, { childList: true, subtree: true, characterData: true });
    }
    this.renderDocument(this.collectDecorations());
  }

  /** Whether the editor is currently editable (`false` in read-only mode). */
  get editable(): boolean {
    if (this.props.editable) {
      return this.props.editable(this.state);
    }
    return true;
  }

  private syncEditableAttr(): void {
    // As an attribute (same as the property in browsers; also honoured by DOM test environments).
    this.dom.setAttribute('contenteditable', this.editable ? 'true' : 'false');
  }

  /** Updates view properties (such as `editable`) and triggers re-sync. */
  setProps(next: Partial<DirectEditorProps>): void {
    this.props = { ...this.props, ...next };
    this.syncEditableAttr();
  }

  /** Dispatches a transaction through `dispatchTransaction` or directly updates state. */
  dispatch(tr: Transaction): void {
    if (this.isDestroyed) return;
    if (this.props.dispatchTransaction) {
      this.props.dispatchTransaction(tr);
    } else {
      this.updateState(this.state.apply(tr));
      if (tr.scrolledIntoView) this.scrollSelectionIntoView();
    }
  }

  /**
   * Scrolls the nearest scrolling ancestor so the selection's head is visible, with some room
   * around it. What a transaction marked with `scrollIntoView()` asks for.
   */
  scrollSelectionIntoView(margin = 40): void {
    if (this.isDestroyed || this.composing) return;
    let scroller: HTMLElement | null = null;
    for (let node = this.dom.parentElement; node; node = node.parentElement) {
      const { overflowY } = getComputedStyle(node);
      if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) {
        scroller = node;
        break;
      }
    }
    if (!scroller) return;
    const box = scroller.getBoundingClientRect();
    if (box.height === 0) return; // no layout (e.g. hidden, or jsdom)
    const head = Math.max(0, Math.min(this.state.selection.head, this.state.doc.content.size));
    const coords = this.coordsAtPos(head);
    const room = Math.min(margin, box.height / 4);
    if (coords.top < box.top + room) {
      scroller.scrollTop -= box.top + room - coords.top;
    } else if (coords.bottom > box.bottom - room) {
      scroller.scrollTop += coords.bottom - (box.bottom - room);
    }
  }

  /** Applies a new {@link EditorState}, updates plugin views, and reconciles DOM safely. */
  updateState(state: EditorState): void {
    if (this.isDestroyed) return;
    const prevState = this.state;
    this.state = state;
    this.syncEditableAttr();

    // IME freeze: never tear down DOM while Hangul/CJK composition is active
    if (!this.composing) {
      const decorations = this.collectDecorations();
      // Nothing visible changed (typically the caret moved inside one block): leave the DOM
      // alone. A DOM that no longer matches the model is still rebuilt.
      if (
        state.doc === prevState.doc &&
        decorationKey(decorations) === this.renderedDecorationKey &&
        !this.hasForeignChanges()
      ) {
        this.syncNodeSelection();
      } else {
        this.renderDocument(decorations);
      }
      this.syncSelectionToDOM();
    }

    for (const pv of this.pluginViews) {
      pv.update?.(this, prevState);
    }
  }

  /** Focuses the editable DOM surface. */
  focus(): void {
    if (typeof this.dom.focus === 'function') {
      this.dom.focus();
    }
  }

  /** Returns the rendered DOM element starting at document position `pos`. */
  nodeDOM(pos: number): HTMLElement | null {
    return this.nodeDomByPos.get(pos) ?? null;
  }

  /** Returns approximate viewport coordinates `{ top, bottom, left, right }` for `pos`. */
  coordsAtPos(pos: number): { top: number; bottom: number; left: number; right: number } {
    const domPos = this.domAtPos(pos);
    try {
      const range = document.createRange();
      range.setStart(domPos.node, domPos.offset);
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      if (rect && (rect.top !== 0 || rect.left !== 0 || rect.height !== 0)) {
        return { top: rect.top, bottom: rect.bottom || rect.top + 18, left: rect.left, right: rect.right };
      }
    } catch {
      // Fallback below (e.g. jsdom without layout engine)
    }
    const el = domPos.node instanceof HTMLElement ? domPos.node : (domPos.node.parentElement ?? this.dom);
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom || r.top + 18, left: r.left, right: r.right };
  }

  /** Estimates document position from viewport coordinates `{ left, top }`. */
  posAtCoords(coords: { left: number; top: number }): { pos: number; inside: number } | null {
    const doc = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
    };
    if (typeof doc.caretRangeFromPoint === 'function') {
      const r = doc.caretRangeFromPoint(coords.left, coords.top);
      if (r) {
        return { pos: this.posAtDOM(r.startContainer, r.startOffset), inside: -1 };
      }
    } else if (typeof doc.caretPositionFromPoint === 'function') {
      const p = doc.caretPositionFromPoint(coords.left, coords.top);
      if (p) {
        return { pos: this.posAtDOM(p.offsetNode, p.offset), inside: -1 };
      }
    }
    return { pos: this.state.selection.from, inside: -1 };
  }

  /**
   * Maps a DOM `(node, offset)` pair back to a model document offset, skipping `.pm-md-meta` widgets.
   *
   * Element carets (`(p, 0)` in an empty paragraph, `(p, n)` after a widget or at line end,
   * `(strong, 1)` after bold text) are resolved from the nearest rendered text / node / widget
   * around the boundary, so they land inside the textblock rather than before it.
   */
  posAtDOM(domNode: globalThis.Node, offset: number): number {
    const range = this.textRangeByDom.get(domNode);
    if (range) {
      return Math.min(range.to, range.from + Math.max(0, offset));
    }
    // Inside a synthetic widget -> its position
    for (let cur: globalThis.Node | null = domNode; cur && cur !== this.dom; cur = cur.parentNode) {
      if (isWidgetEl(cur)) {
        const widgetPos = this.posByDom.get(cur);
        if (widgetPos !== undefined) return widgetPos;
      }
    }

    let node: globalThis.Node | null = domNode;
    let off = offset;
    while (node) {
      if (node.nodeType === 1) {
        const kids = node.childNodes;
        const at = Math.max(0, Math.min(off, kids.length));
        for (let i = at - 1; i >= 0; i--) {
          const p = this.lastPosIn(kids[i]);
          if (p !== null) return p;
        }
        for (let i = at; i < kids.length; i++) {
          const p = this.firstPosIn(kids[i]);
          if (p !== null) return p;
        }
      }
      const holeStart = this.holeStartByDom.get(node);
      if (holeStart !== undefined) return holeStart;
      if (node === this.dom) break;
      const mapped = this.posByDom.get(node);
      if (mapped !== undefined) return mapped;
      const parent: globalThis.Node | null = node.parentNode;
      if (!parent) break;
      off = Array.prototype.indexOf.call(parent.childNodes, node) as number;
      node = parent;
    }
    return this.state.selection.from;
  }

  /** First model position rendered inside `n` (text start, widget, node start), or null. */
  private firstPosIn(n: globalThis.Node): number | null {
    const range = this.textRangeByDom.get(n);
    if (range) return range.from;
    if (n.nodeType !== 1) return null;
    if (isWidgetEl(n)) return this.posByDom.get(n) ?? null;
    const mapped = this.posByDom.get(n);
    const holeStart = this.holeStartByDom.get(n);
    if (mapped !== undefined && holeStart === undefined) {
      const hole = this.holeByPos.get(mapped + 1);
      if (hole) return this.firstPosIn(hole) ?? mapped + 1;
      return mapped;
    }
    for (let i = 0; i < n.childNodes.length; i++) {
      const p = this.firstPosIn(n.childNodes[i]);
      if (p !== null) return p;
    }
    return holeStart ?? null;
  }

  /** Last model position rendered inside `n` (text end, widget, node end), or null. */
  private lastPosIn(n: globalThis.Node): number | null {
    const range = this.textRangeByDom.get(n);
    if (range) return range.to;
    if (n.nodeType !== 1) return null;
    if (isWidgetEl(n)) return this.posByDom.get(n) ?? null;
    const mapped = this.posByDom.get(n);
    const holeStart = this.holeStartByDom.get(n);
    if (mapped !== undefined && holeStart === undefined) {
      const hole = this.holeByPos.get(mapped + 1);
      if (hole) return this.lastPosIn(hole) ?? mapped + 1;
      return mapped + this.nodeSizeAt(mapped);
    }
    for (let i = n.childNodes.length - 1; i >= 0; i--) {
      const p = this.lastPosIn(n.childNodes[i]);
      if (p !== null) return p;
    }
    return holeStart ?? null;
  }

  /** Size of the node starting at `pos` (0 if none). */
  private nodeSizeAt(pos: number): number {
    if (pos < 0 || pos > this.state.doc.content.size) return 0;
    return this.state.doc.resolve(pos).nodeAfter?.nodeSize ?? 0;
  }

  /** Maps a model document offset `pos` to a DOM `{ node, offset }`. */
  domAtPos(pos: number): { node: globalThis.Node; offset: number } {
    for (const r of this.textNodeRanges) {
      if (pos >= r.from && pos <= r.to) {
        return { node: r.dom, offset: pos - r.from };
      }
    }
    const $pos = this.state.doc.resolve(pos);
    if ($pos.depth > 0 && $pos.parent.isTextblock) {
      const hole = this.holeByPos.get($pos.start());
      if (hole) {
        const kids = Array.from(hole.childNodes);
        // Just before an inline node (image, hard break...) starting at pos
        const beforeIdx = kids.findIndex((k) => !isWidgetEl(k) && this.posByDom.get(k) === pos);
        if (beforeIdx >= 0) return { node: hole, offset: beforeIdx };
        // Just after an inline node ending at pos
        const afterIdx = kids.findIndex((k) => {
          if (isWidgetEl(k)) return false;
          const p = this.posByDom.get(k);
          return p !== undefined && p + this.nodeSizeAt(p) === pos;
        });
        if (afterIdx >= 0) return { node: hole, offset: afterIdx + 1 };
        // Empty textblock: before the trailing <br>, after any leading widgets
        const brIdx = kids.findIndex(
          (k) => k instanceof HTMLElement && k.getAttribute('data-md-trailing-break') === 'true'
        );
        if (brIdx >= 0) return { node: hole, offset: brIdx };
        return { node: hole, offset: pos <= $pos.start() ? 0 : kids.length };
      }
    }
    for (let d = $pos.depth; d >= 1; d--) {
      const el = this.nodeDomByPos.get($pos.before(d));
      if (el) return { node: el, offset: 0 };
    }
    return { node: this.dom, offset: 0 };
  }

  /** Tears down DOM event listeners, NodeViews, and plugin views. */
  destroy(): void {
    if (this.isDestroyed) return;
    this.isDestroyed = true;
    document.removeEventListener('selectionchange', this.onDocSelectionChange);
    this.domObserver?.disconnect();
    this.domObserver = null;
    this.blockCache.clear();
    for (const rec of this.nodeViews.values()) {
      rec.nodeView.destroy?.();
    }
    this.nodeViews.clear();
    for (const pv of this.pluginViews) {
      pv.destroy?.();
    }
    this.pluginViews = [];
    this.dom.remove();
  }

  // -------------------------------------------------------------------------
  // Rendering Engine
  // -------------------------------------------------------------------------

  private collectDecorations(): Decoration[] {
    const all: Decoration[] = [];
    for (const plugin of this.state.plugins) {
      const set = plugin.props.decorations?.(this.state);
      if (set) {
        all.push(...set.find());
      }
    }
    return all;
  }

  /** Records which top-level blocks were changed by something other than this view. */
  private noteForeignMutations(records: MutationRecord[]): void {
    for (const record of records) {
      let node: globalThis.Node | null = record.target;
      if (node === this.dom) {
        this.rootDirty = true;
        continue;
      }
      while (node && node.parentNode !== this.dom) node = node.parentNode;
      if (node) this.foreignDirty.add(node);
    }
  }

  /** True when DOM outside node views differs from what the last render produced. */
  private hasForeignChanges(): boolean {
    if (this.domObserver) this.noteForeignMutations(this.domObserver.takeRecords());
    if (this.rootDirty) return true;
    for (const dom of this.foreignDirty) {
      if (!this.nodeViewBlockDoms.has(dom)) return true;
    }
    return false;
  }

  private renderDocument(decorations: Decoration[]): void {
    if (this.domObserver) this.noteForeignMutations(this.domObserver.takeRecords());
    // Re-attaching reused node view DOM moves it, which drops focus from an editor inside it
    // (code block / math CodeMirror, html or YAML textarea, image inputs). Blocks that stay in
    // place are no longer moved, but one that shifts still is: remember the focused element
    // and its caret first, and restore them once the new DOM is in place.
    const focusKeeper = this.captureNodeViewFocus();
    const nodeDecos = new Map<number, string[]>();
    const inlineDecos: Decoration[] = [];
    const widgetDecos: Decoration[] = [];

    for (const d of decorations) {
      if (d.kind === 'node') {
        const cls = d.attrs?.class;
        if (cls) {
          const list = nodeDecos.get(d.from) ?? [];
          list.push(cls);
          nodeDecos.set(d.from, list);
        }
      } else if (d.kind === 'inline') {
        inlineDecos.push(d);
      } else if (d.kind === 'widget') {
        widgetDecos.push(d);
      }
    }

    // Track old nodeviews to reuse matching instances across re-renders
    const reusable = new Map<HTMLElement, MountedNodeViewRecord>(this.nodeViews);
    const nextNodeViews = new Map<HTMLElement, MountedNodeViewRecord>();
    const nextNodeDomByPos = new Map<number, HTMLElement>();
    const nextPosByDom = new Map<globalThis.Node, number>();
    const nextTextRanges: Array<{ dom: Text; from: number; to: number }> = [];
    const nextHoleByPos = new Map<number, HTMLElement>();
    const nextHoleStartByDom = new Map<globalThis.Node, number>();

    // Decorated ranges in document order, to tell quickly whether a block has any decoration
    const decoRanges = decorations.map((d) => ({ from: d.from, to: d.to })).sort((a, b) => a.from - b.from);
    let decoCursor = 0;
    let decoReach = -1;
    /** Blocks must be asked in document order. */
    const blockHasDecoration = (from: number, to: number): boolean => {
      while (decoCursor < decoRanges.length && decoRanges[decoCursor].from < from) {
        decoReach = Math.max(decoReach, decoRanges[decoCursor].to);
        decoCursor++;
      }
      if (decoReach >= from) return true;
      return decoCursor < decoRanges.length && decoRanges[decoCursor].from <= to;
    };

    /** Set while a top-level block is rendered from scratch; null while reusing or outside one. */
    let recorder: BlockRecorder | null = null;

    const reusableDomByPos = new Map<number, HTMLElement>();
    for (const [domEl, rec] of reusable.entries()) reusableDomByPos.set(rec.pos, domEl);

    // Helper to find or build a NodeView
    const getOrCreateNodeView = (node: DocNode, pos: number): NodeView | null => {
      const ctor = this.props.nodeViews?.[node.type.name];
      if (!ctor) return null;
      if (recorder) recorder.hasNodeView = true;

      // Try reusing the NodeView of the same node type that was at this position
      const domAtPos = reusableDomByPos.get(pos);
      const recAtPos = domAtPos ? reusable.get(domAtPos) : undefined;
      if (domAtPos && recAtPos && recAtPos.node.type === node.type && recAtPos.nodeView.update?.(node)) {
        reusable.delete(domAtPos);
        nextNodeViews.set(domAtPos, { pos, node, nodeView: recAtPos.nodeView });
        return recAtPos.nodeView;
      }
      // Fallback: try matching by node identity or type in sequence
      for (const [domEl, rec] of reusable.entries()) {
        if (rec.node === node || (rec.node.type === node.type && rec.nodeView.update?.(node))) {
          reusable.delete(domEl);
          const updatedRec: MountedNodeViewRecord = { pos, node, nodeView: rec.nodeView };
          nextNodeViews.set(domEl, updatedRec);
          return rec.nodeView;
        }
      }

      const nv = ctor(node, this, () => {
        const rec = nextNodeViews.get(nv.dom) ?? this.nodeViews.get(nv.dom);
        return rec?.pos;
      });
      nextNodeViews.set(nv.dom, { pos, node, nodeView: nv });
      return nv;
    };

    const renderNode = (node: DocNode, pos: number): globalThis.Node => {
      const nv = getOrCreateNodeView(node, pos);
      if (nv) {
        nextNodeDomByPos.set(pos, nv.dom);
        nextPosByDom.set(nv.dom, pos);
        const extraClasses = nodeDecos.get(pos);
        if (extraClasses) {
          for (const cls of extraClasses.join(' ').split(/\s+/).filter(Boolean)) {
            nv.dom.classList.add(cls);
          }
        }
        return nv.dom;
      }

      const spec: DOMOutputSpec = node.type.spec.toDOM ? node.type.spec.toDOM(node) : (['div', 0] as const);
      const { dom, contentHole } = buildDOMFromSpec(spec);

      if (dom instanceof HTMLElement) {
        nextNodeDomByPos.set(pos, dom);
        nextPosByDom.set(dom, pos);
        recorder?.nodeDoms.push({ rel: pos - recorder.base, dom });
        const extraClasses = nodeDecos.get(pos);
        if (extraClasses) {
          for (const cls of extraClasses.join(' ').split(/\s+/).filter(Boolean)) {
            dom.classList.add(cls);
          }
        }
      }

      if (contentHole && !node.isLeaf) {
        nextHoleByPos.set(pos + 1, contentHole);
        nextHoleStartByDom.set(contentHole, pos + 1);
        recorder?.holes.push({ rel: pos + 1 - recorder.base, dom: contentHole });
        if (node.isTextblock && !node.type.spec.code) {
          renderTextblockChildren(node, pos + 1, contentHole);
        } else {
          let childPos = pos + 1;
          for (let i = 0; i < node.childCount; i++) {
            const child = node.child(i);
            if (child.isText) {
              const t = document.createTextNode(child.text ?? '');
              nextTextRanges.push({ dom: t, from: childPos, to: childPos + child.nodeSize });
              recorder?.texts.push({
                dom: t,
                from: childPos - recorder.base,
                to: childPos + child.nodeSize - recorder.base
              });
              contentHole.appendChild(t);
            } else {
              contentHole.appendChild(renderNode(child, childPos));
            }
            childPos += child.nodeSize;
          }
        }
      }

      return dom;
    };

    const renderTextblockChildren = (block: DocNode, contentStart: number, host: HTMLElement): void => {
      const contentEnd = contentStart + block.content.size;
      const blockWidgets = widgetDecos.filter((w) => w.from >= contentStart && w.from <= contentEnd);
      const blockInlines = inlineDecos.filter((d) => d.to > contentStart && d.from < contentEnd);

      const emitWidgetsAt = (pos: number, sideFilter: (side: number) => boolean) => {
        for (const w of blockWidgets) {
          if (w.from === pos && sideFilter(w.spec?.side ?? 1) && w.toDOM) {
            const widgetEl = w.toDOM();
            widgetEl.setAttribute('data-md-widget', 'true');
            if (w.spec?.ignoreSelection !== false) {
              widgetEl.contentEditable = 'false';
            }
            nextPosByDom.set(widgetEl, pos);
            host.appendChild(widgetEl);
          }
        }
      };

      // Emit leading widgets (e.g. heading `# ` prefix at contentStart with side < 0)
      emitWidgetsAt(contentStart, (s) => s < 0);

      if (block.childCount === 0) {
        emitWidgetsAt(contentStart, (s) => s >= 0);
        const br = document.createElement('br');
        br.setAttribute('data-md-trailing-break', 'true');
        host.appendChild(br);
        return;
      }

      let curPos = contentStart;
      for (let i = 0; i < block.childCount; i++) {
        const child = block.child(i);
        const childEnd = curPos + child.nodeSize;

        if (!child.isText) {
          emitWidgetsAt(curPos, (s) => s < 0 && curPos !== contentStart);
          host.appendChild(renderNode(child, curPos));
          emitWidgetsAt(childEnd, (s) => s >= 0);
          curPos = childEnd;
          continue;
        }

        // Split text node at inline decoration boundaries and widget boundaries
        const cutPoints = new Set<number>([curPos, childEnd]);
        for (const w of blockWidgets) {
          if (w.from > curPos && w.from < childEnd) cutPoints.add(w.from);
        }
        for (const d of blockInlines) {
          if (d.from > curPos && d.from < childEnd) cutPoints.add(d.from);
          if (d.to > curPos && d.to < childEnd) cutPoints.add(d.to);
        }
        const sortedPoints = Array.from(cutPoints).sort((a, b) => a - b);

        for (let p = 0; p < sortedPoints.length - 1; p++) {
          const segFrom = sortedPoints[p];
          const segTo = sortedPoints[p + 1];
          if (segFrom > contentStart) {
            emitWidgetsAt(segFrom, (s) => s < 0);
          }

          const segText = (child.text ?? '').slice(segFrom - curPos, segTo - curPos);
          const textNode = document.createTextNode(segText);
          nextTextRanges.push({ dom: textNode, from: segFrom, to: segTo });
          recorder?.texts.push({ dom: textNode, from: segFrom - recorder.base, to: segTo - recorder.base });

          let wrapped: globalThis.Node = wrapWithMarks(textNode, child.marks);

          const activeInlines = blockInlines.filter((d) => d.from <= segFrom && d.to >= segTo);
          if (activeInlines.length > 0) {
            const span = document.createElement('span');
            span.className = activeInlines
              .map((d) => d.attrs?.class)
              .filter(Boolean)
              .join(' ');
            span.appendChild(wrapped);
            wrapped = span;
          }

          host.appendChild(wrapped);
          emitWidgetsAt(segTo, (s) => s >= 0);
        }

        curPos = childEnd;
      }
    };

    const nextCache = new Map<DocNode, CachedBlock[]>();
    const keepInCache = (node: DocNode, block: CachedBlock): void => {
      const list = nextCache.get(node);
      if (list) list.push(block);
      else nextCache.set(node, [block]);
    };
    const nextNodeViewBlockDoms = new Set<globalThis.Node>();
    const topLevelDoms: globalThis.Node[] = [];

    let docPos = 0;
    for (let i = 0; i < this.state.doc.childCount; i++) {
      const child = this.state.doc.child(i);
      const hasDecoration = blockHasDecoration(docPos, docPos + child.nodeSize);

      // Same node object, no decorations, DOM untouched since it was built: keep the DOM
      let cached: CachedBlock | undefined;
      if (!hasDecoration) {
        const candidates = this.blockCache.get(child);
        const at = candidates ? candidates.findIndex((c) => !this.foreignDirty.has(c.dom)) : -1;
        if (candidates && at !== -1) cached = candidates.splice(at, 1)[0];
      }

      if (cached) {
        for (const t of cached.texts) nextTextRanges.push({ dom: t.dom, from: t.from + docPos, to: t.to + docPos });
        for (const n of cached.nodeDoms) {
          nextNodeDomByPos.set(n.rel + docPos, n.dom);
          nextPosByDom.set(n.dom, n.rel + docPos);
        }
        for (const h of cached.holes) {
          nextHoleByPos.set(h.rel + docPos, h.dom);
          nextHoleStartByDom.set(h.dom, h.rel + docPos);
        }
        topLevelDoms.push(cached.dom);
        keepInCache(child, cached);
      } else {
        const rec: BlockRecorder = { base: docPos, hasNodeView: false, texts: [], nodeDoms: [], holes: [] };
        recorder = rec;
        const dom = renderNode(child, docPos);
        recorder = null;
        topLevelDoms.push(dom);
        if (rec.hasNodeView) {
          nextNodeViewBlockDoms.add(dom);
        } else if (!hasDecoration) {
          keepInCache(child, { dom, texts: rec.texts, nodeDoms: rec.nodeDoms, holes: rec.holes });
        }
      }
      docPos += child.nodeSize;
    }

    // Destroy unused old nodeviews
    for (const rec of reusable.values()) {
      rec.nodeView.destroy?.();
    }

    // Put the blocks in place without touching the ones that are already there
    this.syncingDom = true;
    const wanted = new Set(topLevelDoms);
    let current = this.dom.firstChild;
    for (const want of topLevelDoms) {
      // Drop elements that are no longer part of the document first; otherwise one replaced
      // block would make every block after it move
      while (current && current !== want && !wanted.has(current)) {
        const stale: ChildNode = current;
        current = current.nextSibling;
        stale.remove();
      }
      if (current === want) {
        current = current.nextSibling;
      } else {
        this.dom.insertBefore(want, current);
      }
    }
    while (current) {
      const next: ChildNode | null = current.nextSibling;
      current.remove();
      current = next;
    }
    focusKeeper?.();
    this.syncingDom = false;

    this.blockCache = nextCache;
    this.nodeViewBlockDoms = nextNodeViewBlockDoms;
    this.renderedDecorationKey = decorationKey(decorations);
    // The changes above are this view's own, not foreign ones
    this.domObserver?.takeRecords();
    this.foreignDirty.clear();
    this.rootDirty = false;

    this.nodeViews = nextNodeViews;
    this.nodeDomByPos = nextNodeDomByPos;
    this.posByDom = nextPosByDom;
    this.textNodeRanges = nextTextRanges;
    this.textRangeByDom = new Map(nextTextRanges.map((r) => [r.dom, { from: r.from, to: r.to }]));
    this.holeByPos = nextHoleByPos;
    this.holeStartByDom = nextHoleStartByDom;

    this.syncNodeSelection();
  }

  /** Triggers NodeSelection callbacks (`selectNode` / `deselectNode`) on the matching NodeView. */
  private syncNodeSelection(): void {
    const sel = this.state.selection;
    let selectedNv: NodeView | null = null;
    if (sel.from < sel.to) {
      const domEl = this.nodeDomByPos.get(sel.from);
      if (domEl) {
        selectedNv = this.nodeViews.get(domEl)?.nodeView ?? null;
      }
    }
    if (this.lastSelectedNodeView && this.lastSelectedNodeView !== selectedNv) {
      this.lastSelectedNodeView.deselectNode?.();
    }
    if (selectedNv && selectedNv !== this.lastSelectedNodeView) {
      selectedNv.selectNode?.();
    }
    this.lastSelectedNodeView = selectedNv;
  }

  /**
   * When focus is on an element inside a node view (not the editor root), returns a function that
   * re-focuses it and restores its caret / DOM selection; otherwise null.
   */
  private captureNodeViewFocus(): (() => void) | null {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === this.dom || !this.dom.contains(active)) return null;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
      const { selectionStart, selectionEnd, selectionDirection } = active;
      return () => {
        if (!active.isConnected || document.activeElement === active) return;
        active.focus({ preventScroll: true });
        if (selectionStart !== null && selectionEnd !== null) {
          try {
            active.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined);
          } catch {
            // Input types without a text selection (number etc.)
          }
        }
      };
    }
    const sel = window.getSelection();
    const range =
      sel && sel.rangeCount > 0 && sel.anchorNode && active.contains(sel.anchorNode)
        ? { an: sel.anchorNode, ao: sel.anchorOffset, fn: sel.focusNode ?? sel.anchorNode, fo: sel.focusOffset }
        : null;
    return () => {
      if (!active.isConnected || document.activeElement === active) return;
      active.focus({ preventScroll: true });
      if (range && range.an.isConnected && range.fn.isConnected) {
        try {
          window.getSelection()?.setBaseAndExtent(range.an, range.ao, range.fn, range.fo);
        } catch {
          // The caret's nodes changed; the embedded editor re-syncs its own selection
        }
      }
    };
  }

  private syncSelectionToDOM(): void {
    const active = document.activeElement;
    // Only when the editor root itself has focus: an editor inside a node view (code block or
    // math CodeMirror, inputs) owns the DOM selection, and moving it would steal its focus.
    if (active && active !== this.dom) {
      return;
    }
    const sel = window.getSelection();
    if (!sel) return;
    try {
      // Anchor and head, not from/to: a selection made right to left (dragging backwards,
      // Shift+Left) must keep its direction, or the next mouse move extends the wrong end.
      const { anchor, head, empty } = this.state.selection;
      const base = this.domAtPos(anchor);
      const extent = empty ? base : this.domAtPos(head);
      // Already there (the usual case while the mouse drags): rewriting it would restart the
      // browser's own selection gesture.
      if (
        sel.rangeCount > 0 &&
        sel.anchorNode === base.node &&
        sel.anchorOffset === base.offset &&
        sel.focusNode === extent.node &&
        sel.focusOffset === extent.offset
      ) {
        return;
      }
      this.syncingDom = true;
      if (typeof sel.setBaseAndExtent === 'function') {
        sel.setBaseAndExtent(base.node, base.offset, extent.node, extent.offset);
      } else {
        const start = this.domAtPos(this.state.selection.from);
        const end = empty ? start : this.domAtPos(this.state.selection.to);
        const range = document.createRange();
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      this.syncingDom = false;
    } catch {
      this.syncingDom = false;
    }
  }

  // -------------------------------------------------------------------------
  // Event Handling (IME-safe)
  // -------------------------------------------------------------------------

  private isStoppedByNodeView(event: Event): boolean {
    const target = event.target as globalThis.Node | null;
    if (!target) return false;
    for (const [domEl, rec] of this.nodeViews.entries()) {
      if (domEl === target || domEl.contains(target)) {
        if (rec.nodeView.stopEvent?.(event)) return true;
      }
    }
    return false;
  }

  private bindEvents(): void {
    document.addEventListener('selectionchange', this.onDocSelectionChange);

    this.dom.addEventListener('compositionstart', (e) => {
      if (this.isStoppedByNodeView(e)) return;
      this.composing = true;
      const { $from } = this.state.selection;
      if ($from.parent.isTextblock && !$from.parent.type.spec.code) {
        const blockPos = $from.before();
        const blockDom = this.nodeDomByPos.get(blockPos);
        this.composingBaseline = {
          blockPos,
          text: blockDom ? extractVisibleTextWithoutWidgets(blockDom) : $from.parent.textContent
        };
      } else {
        this.composingBaseline = null;
      }
      for (const plugin of this.state.plugins) {
        plugin.props.handleDOMEvents?.compositionstart?.(this, e);
      }
    });

    this.dom.addEventListener('compositionupdate', (e) => {
      if (this.isStoppedByNodeView(e)) return;
      for (const plugin of this.state.plugins) {
        plugin.props.handleDOMEvents?.compositionupdate?.(this, e);
      }
    });

    this.dom.addEventListener('compositionend', (e) => {
      if (this.isStoppedByNodeView(e)) return;
      this.composing = false;
      if (this.composingBaseline) {
        const blockDom = this.nodeDomByPos.get(this.composingBaseline.blockPos);
        const currentDomText = blockDom ? extractVisibleTextWithoutWidgets(blockDom) : null;
        if (currentDomText !== null && currentDomText !== this.composingBaseline.text) {
          this.syncDomTextDeltaToModel();
        }
        this.composingBaseline = null;
      }
      for (const plugin of this.state.plugins) {
        plugin.props.handleDOMEvents?.compositionend?.(this, e);
      }
    });

    this.dom.addEventListener('keydown', (e) => {
      if (this.isStoppedByNodeView(e)) return;
      for (const plugin of this.state.plugins) {
        if (plugin.props.handleDOMEvents?.keydown?.(this, e)) return;
      }
      if (e.isComposing || e.keyCode === 229 || e.which === 229) {
        return;
      }
      if (this.props.handleKeyDown?.(this, e)) return;
      for (const plugin of this.state.plugins) {
        if (plugin.props.handleKeyDown?.(this, e)) return;
      }
    });

    this.dom.addEventListener('beforeinput', (e) => {
      if (this.isStoppedByNodeView(e)) return;
      if (!this.editable) {
        e.preventDefault();
        return;
      }
      // Native undo / redo would change the DOM without the model; the editor history (Ctrl+Z
      // keymap, Edit menu) owns undo.
      if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
        e.preventDefault();
        return;
      }
      if (this.composing || e.isComposing || e.inputType === 'insertCompositionText') {
        return;
      }
      if (e.inputType === 'insertText' && typeof e.data === 'string') {
        const { from, to } = this.state.selection;
        const text = e.data;
        const deflt = () => this.state.tr.insertText(text, from, to);
        for (const plugin of this.state.plugins) {
          if (plugin.props.handleTextInput?.(this, from, to, text, deflt)) {
            e.preventDefault();
            return;
          }
        }
        e.preventDefault();
        this.dispatch(deflt().scrollIntoView());
      }
    });

    this.dom.addEventListener('input', (e) => {
      if (this.isStoppedByNodeView(e)) return;
      if (this.composing) return;
      const inputEvt = e as InputEvent;
      if (inputEvt.inputType === 'insertCompositionText') return;
      this.syncDomTextDeltaToModel();
    });

    this.dom.addEventListener('click', (e) => {
      if (this.isStoppedByNodeView(e)) return;
      const pos = this.posAtDOM(e.target as globalThis.Node, 0);
      const $pos = this.state.doc.resolve(pos);
      for (const plugin of this.state.plugins) {
        if ($pos.depth > 0) {
          const node = $pos.parent;
          const nodePos = $pos.before();
          if (plugin.props.handleClickOn?.(this, pos, node, nodePos, e, true)) return;
        }
        // Check ancestor nodes (e.g. task_item checkbox click)
        for (let d = $pos.depth; d >= 1; d--) {
          if (plugin.props.handleClickOn?.(this, pos, $pos.node(d), $pos.before(d), e, false)) return;
        }
        if (plugin.props.handleClick?.(this, pos, e)) return;
      }
      this.props.handleClick?.(this, pos, e);
    });

    this.dom.addEventListener('drop', (e) => {
      if (this.isStoppedByNodeView(e)) return;
      if (this.props.handleDrop?.(this, e, null, false)) return;
      for (const plugin of this.state.plugins) {
        if (plugin.props.handleDrop?.(this, e, null, false)) return;
      }
    });

    this.dom.addEventListener('paste', (e) => {
      if (this.isStoppedByNodeView(e)) return;
      if (!this.editable) {
        e.preventDefault();
        return;
      }
      if (this.props.handlePaste?.(this, e)) return;
      for (const plugin of this.state.plugins) {
        if (plugin.props.handlePaste?.(this, e)) return;
      }
      const internal = e.clipboardData?.getData(INTERNAL_CLIPBOARD_MIME) || '';
      const text = internal || e.clipboardData?.getData('text/plain');
      if (text !== undefined && text !== '') {
        e.preventDefault();
        if (this.props.clipboardTextParser && (internal || looksLikeRichMarkdown(text))) {
          // Markdown drops the spaces at a paragraph's edges; an inline copy of " word" keeps them.
          const edges = internal ? /^([ \t]*)([^]*?)([ \t]*)$/.exec(text) : null;
          const lead = edges?.[1] ?? '';
          const trail = edges?.[3] ?? '';
          const parsed = this.props.clipboardTextParser(edges ? edges[2] : text);
          if (parsed && parsed.childCount > 0) {
            const { from, to } = this.state.selection;
            const only = parsed.childCount === 1 ? parsed.firstChild : null;
            if (only?.type.name === 'paragraph') {
              let plain = true;
              only.content.forEach((n) => {
                if (!n.isText || n.marks.length > 0) plain = false;
              });
              if (plain) {
                // Unformatted text takes the formatting of where it lands (inside code or a link).
                this.dispatch(this.state.tr.insertText(lead + only.textContent + trail).scrollIntoView());
                return;
              }
              const schema = this.state.schema;
              let content = only.content;
              if (lead) content = Fragment.from(schema.text(lead)).append(content);
              if (trail) content = content.append(Fragment.from(schema.text(trail)));
              this.dispatch(this.state.tr.replaceWith(from, to, content).scrollIntoView());
            } else {
              const tr =
                pasteBlocksInline(this.state, parsed.content) ?? this.state.tr.replaceWith(from, to, parsed.content);
              this.dispatch(tr.scrollIntoView());
            }
            return;
          }
        }
        this.dispatch(this.state.tr.insertText(text).scrollIntoView());
      }
    });

    const writeClipboard = (e: ClipboardEvent): boolean => {
      if (this.state.selection.empty || !this.props.clipboardTextSerializer || !e.clipboardData) return false;
      const { from, to } = this.state.selection;
      const payload = clipboardPayload(this.state.doc, from, to, this.props.clipboardTextSerializer);
      if (!payload) return false;
      e.clipboardData.setData('text/plain', payload.text);
      e.clipboardData.setData(INTERNAL_CLIPBOARD_MIME, payload.markdown);
      e.preventDefault();
      return true;
    };

    this.dom.addEventListener('copy', (e) => {
      if (this.isStoppedByNodeView(e)) return;
      writeClipboard(e);
    });

    this.dom.addEventListener('cut', (e) => {
      if (this.isStoppedByNodeView(e)) return;
      if (!writeClipboard(e)) return;
      if (this.editable) this.dispatch(this.state.tr.deleteSelection().scrollIntoView());
    });

    // Triple click: inside inline code select just the code (between the backticks), anywhere
    // else select the whole block's text without spilling into the next block.
    this.dom.addEventListener('mousedown', (e) => {
      if (e.detail !== 3 || e.button !== 0 || e.shiftKey) return;
      if (this.isStoppedByNodeView(e)) return;
      const hit = this.posAtCoords({ left: e.clientX, top: e.clientY });
      if (!hit) return;
      const range = tripleClickRange(this.state.doc, hit.pos);
      if (!range) return;
      e.preventDefault();
      this.dispatch(this.state.tr.setSelection(TextSelection.create(this.state.doc, range.from, range.to)));
    });
  }

  /**
   * Takes the DOM selection into the state now, instead of waiting for the `selectionchange`
   * event. A handler that dispatches right after the browser moved the caret (a mouseup coming
   * quickly after its mousedown) calls this first, or rendering would put the old caret back.
   */
  readDomSelection(): void {
    this.handleDocumentSelectionChange();
  }

  private handleDocumentSelectionChange(): void {
    if (this.syncingDom || this.composing || this.isDestroyed) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const anchorNode = sel.anchorNode;
    if (!anchorNode || !this.dom.contains(anchorNode)) return;

    // Skip if focus is inside an isolated NodeView input/textarea
    const active = document.activeElement;
    if (active && active !== this.dom && this.dom.contains(active)) return;

    const anchor = this.posAtDOM(sel.anchorNode!, sel.anchorOffset);
    const head = sel.isCollapsed ? anchor : this.posAtDOM(sel.focusNode!, sel.focusOffset);
    if (anchor !== this.state.selection.anchor || head !== this.state.selection.head) {
      const nextSel = TextSelection.create(this.state.doc, anchor, head);
      if (!nextSel.eq(this.state.selection)) {
        this.dispatch(this.state.tr.setSelection(nextSel));
      }
    }
  }

  private syncDomTextDeltaToModel(): void {
    const { $from } = this.state.selection;
    if (!$from.parent.isTextblock || $from.parent.type.spec.code) return;
    const blockPos = $from.before();
    const blockDom = this.nodeDomByPos.get(blockPos);
    if (!blockDom) return;

    const domText = extractVisibleTextWithoutWidgets(blockDom);
    const modelText = $from.parent.textContent;
    if (domText === modelText) return;

    // Compute minimal prefix/suffix diff so inline marks outside the edited range are preserved
    let prefix = 0;
    const minLen = Math.min(modelText.length, domText.length);
    while (prefix < minLen && modelText[prefix] === domText[prefix]) prefix++;

    let modelEnd = modelText.length;
    let domEnd = domText.length;
    while (modelEnd > prefix && domEnd > prefix && modelText[modelEnd - 1] === domText[domEnd - 1]) {
      modelEnd--;
      domEnd--;
    }

    const start = $from.start();
    const inserted = domText.slice(prefix, domEnd);
    const replaceFrom = start + prefix;
    const replaceTo = start + modelEnd;

    let tr = this.state.tr;
    if (inserted) {
      const $ins = this.state.doc.resolve(replaceFrom);
      const marks = $ins.parent.isTextblock ? $ins.marks() : Mark.none;
      tr = tr.replaceWith(replaceFrom, replaceTo, this.state.schema.text(inserted, marks));
      tr.setSelection(TextSelection.create(tr.doc, Math.min(replaceFrom + inserted.length, tr.doc.content.size)));
    } else {
      tr = tr.delete(replaceFrom, replaceTo);
      tr.setSelection(TextSelection.create(tr.doc, Math.min(replaceFrom, tr.doc.content.size)));
    }
    this.dispatch(tr);
  }
}

/** Clipboard type carrying the selection as Markdown, so pastes inside the editor keep formatting. */
export const INTERNAL_CLIPBOARD_MIME = 'application/x-md-editor-markdown';

/** Stands in for inline nodes without text (images, math) while copying. */
const OBJECT_REPLACEMENT = String.fromCharCode(0xfffc);

/**
 * What a copy of `from..to` puts on the clipboard.
 *
 * Inside one textblock, `text` is the text as shown, with no list marker, heading `#` or
 * backticks, so a word copied from `` 1. `cmd` `` pastes as `cmd`. A selection with inline
 * nodes that have no text (images, math) uses inline Markdown instead so they are not lost.
 * Across blocks, `text` stays Markdown. `markdown` keeps the formatting for pastes back into
 * the editor; for a single block it holds only the inline content, so it pastes inline.
 */
export function clipboardPayload(
  doc: DocNode,
  from: number,
  to: number,
  serialize: (doc: DocNode) => string
): { text: string; markdown: string } | null {
  if (from >= to) return null;
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  const sameBlock = $from.parent === $to.parent && $from.parent.isTextblock && $from.start() === $to.start();
  if (!sameBlock) {
    const md = serialize(doc.cut(from, to));
    return md ? { text: md, markdown: md } : null;
  }

  const block = $from.parent;
  const start = $from.start();
  const plain = doc.textBetween(from, to, '', (node) => (node.type.name === 'hard_break' ? '\n' : OBJECT_REPLACEMENT));
  if (block.type.spec.code) {
    return plain ? { text: plain, markdown: plain } : null;
  }
  const paragraph = doc.type.schema.nodes.paragraph;
  // Spaces at the edges are kept outside the Markdown, which would drop them when parsed back.
  const lead = /^[ \t]*/.exec(plain)?.[0] ?? '';
  const trail = lead.length < plain.length ? (/[ \t]*$/.exec(plain)?.[0] ?? '') : '';
  const inline = block.content.cut(from - start + lead.length, to - start - trail.length);
  const markdown = paragraph
    ? lead + serialize(doc.type.create(null, paragraph.create(null, inline))).trim() + trail
    : plain;
  const text = plain.includes(OBJECT_REPLACEMENT) ? markdown : plain;
  return text ? { text, markdown } : null;
}

/**
 * Pastes `blocks` at a caret (or a selection) inside one textblock by splitting it there: a
 * pasted first paragraph continues the text before the caret and the text after the caret
 * continues a pasted last paragraph, the way typing the text would have put it. `null` when
 * that does not apply (empty block, code, selection across blocks, content the parent cannot
 * hold) and the caller should insert the blocks as they are.
 */
function pasteBlocksInline(state: EditorState, blocks: Fragment): Transaction | null {
  const { $from, $to, from, to } = state.selection;
  const block = $from.parent;
  if ($from.depth === 0 || !block.isTextblock || block.type.spec.code) return null;
  if ($to.parent !== block || $from.start() !== $to.start()) return null;
  const start = $from.start();
  const before = block.content.cut(0, from - start);
  const after = block.content.cut(to - start);
  if (before.size === 0 && after.size === 0) return null;

  const nodes: DocNode[] = [];
  blocks.forEach((node) => nodes.push(node));
  if (nodes.some((n) => !n.isBlock)) return null;
  const isParagraph = (n: DocNode) => n.type.name === 'paragraph';

  const first = nodes[0];
  if (isParagraph(first)) nodes[0] = block.copy(before.append(first.content));
  else if (before.size > 0) nodes.unshift(block.copy(before));

  // Where the caret goes: right after the pasted content, before the text that followed it.
  let caretFromEnd: number | null = null;
  const last = nodes[nodes.length - 1];
  if (isParagraph(last)) {
    nodes[nodes.length - 1] = last.copy(last.content.append(after));
    caretFromEnd = after.size + 1;
  } else if (after.size > 0) {
    nodes.push(block.copy(after));
    caretFromEnd = after.size + 1;
  }

  const container = $from.node($from.depth - 1);
  if (nodes.some((n) => !container.type.canContain(n))) return null;

  const blockFrom = $from.before();
  const tr = state.tr.replaceWith(blockFrom, $from.after(), nodes);
  const end = blockFrom + nodes.reduce((sum, n) => sum + n.nodeSize, 0);
  const $caret = tr.doc.resolve(caretFromEnd === null ? end : end - caretFromEnd);
  tr.setSelection(caretFromEnd === null ? Selection.near($caret, -1) : TextSelection.create(tr.doc, $caret.pos));
  return tr;
}

/**
 * Range a triple click at `pos` selects: the inline code span around `pos` if there is one,
 * otherwise the whole textblock's content. `null` leaves the click to the browser.
 */
export function tripleClickRange(doc: DocNode, pos: number): { from: number; to: number } | null {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  const block = $pos.parent;
  if (!block.isTextblock || block.type.spec.code) return null;
  const start = $pos.start();
  const offset = $pos.parentOffset;

  // Inline children as [from, to, isCode], in block-relative offsets.
  const spans: Array<[number, number, boolean]> = [];
  block.forEach((child, childOffset) => {
    const isCode = child.isText && child.marks.some((m) => m.type.name === 'code');
    spans.push([childOffset, childOffset + child.nodeSize, isCode]);
  });
  // A click on a span's edge counts as inside it (the caret lands before or after the text).
  const hit = spans.findIndex(([s, e, code]) => code && offset >= s && offset <= e);
  if (hit >= 0) {
    let first = hit;
    let last = hit;
    while (first > 0 && spans[first - 1][2] && spans[first - 1][1] === spans[first][0]) first--;
    while (last < spans.length - 1 && spans[last + 1][2] && spans[last + 1][0] === spans[last][1]) last++;
    if (spans[last][1] > spans[first][0]) return { from: start + spans[first][0], to: start + spans[last][1] };
  }
  if (block.content.size === 0) return null;
  return { from: start, to: start + block.content.size };
}

function looksLikeRichMarkdown(text: string): boolean {
  return /(^#{1,6}\s|^>\s|^[-*+]\s|^\d+\.\s|^```|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|^\|.+\|)/m.test(text);
}

function isWidgetEl(n: globalThis.Node): boolean {
  return n instanceof HTMLElement && n.getAttribute('data-md-widget') === 'true';
}

function extractVisibleTextWithoutWidgets(el: globalThis.Node): string {
  if (el.nodeType === 3) return el.textContent ?? '';
  if (el instanceof HTMLElement && el.getAttribute('data-md-widget') === 'true') {
    return '';
  }
  let out = '';
  for (let i = 0; i < el.childNodes.length; i++) {
    out += extractVisibleTextWithoutWidgets(el.childNodes[i]);
  }
  return out;
}

function buildDOMFromSpec(spec: DOMOutputSpec): { dom: globalThis.Node; contentHole: HTMLElement | null } {
  if (typeof spec === 'string') {
    return { dom: document.createTextNode(spec), contentHole: null };
  }
  if (spec instanceof HTMLElement) {
    return { dom: spec, contentHole: null };
  }

  const [tag, ...rest] = spec;
  const el = document.createElement(tag);
  let idx = 0;

  if (
    rest.length > 0 &&
    rest[0] !== null &&
    typeof rest[0] === 'object' &&
    !Array.isArray(rest[0]) &&
    !(rest[0] instanceof HTMLElement)
  ) {
    const attrs = rest[0] as Record<string, unknown>;
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined && v !== false) {
        el.setAttribute(k, String(v));
      }
    }
    idx = 1;
  }

  let contentHole: HTMLElement | null = null;
  for (; idx < rest.length; idx++) {
    const item = rest[idx];
    if (item === 0) {
      contentHole = el;
    } else if (item !== null && item !== undefined) {
      const childRes = buildDOMFromSpec(item as DOMOutputSpec);
      el.appendChild(childRes.dom);
      if (childRes.contentHole) {
        contentHole = childRes.contentHole;
      }
    }
  }

  return { dom: el, contentHole };
}

function wrapWithMarks(inner: globalThis.Node, marks: readonly Mark[]): globalThis.Node {
  let current = inner;
  for (let i = marks.length - 1; i >= 0; i--) {
    const mark = marks[i];
    const spec: DOMOutputSpec = mark.type.spec.toDOM ? mark.type.spec.toDOM(mark, true) : (['span', 0] as const);
    const { dom, contentHole } = buildDOMFromSpec(spec);
    if (contentHole) {
      contentHole.appendChild(current);
      current = dom;
    } else if (dom instanceof HTMLElement) {
      dom.appendChild(current);
      current = dom;
    }
  }
  return current;
}
