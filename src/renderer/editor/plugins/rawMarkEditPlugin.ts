/**
 * @fileoverview Typora-style editing of Markdown syntax in the rendered view.
 *
 * {@link expandMarkSourceAtSelection} turns the formatting at the cursor back into its Markdown
 * text — `**bold**`, `[text](url)`, `` `code` ``, or a heading's `## ` prefix — so the markers can
 * be edited directly. The expanded range is tracked by the plugin; once the cursor leaves it, the
 * text is parsed again and the formatting is re-applied (or the heading level updated).
 */

import {
  type DocNode,
  type EditorState,
  type EditorView,
  type Mark,
  type Transaction,
  Plugin,
  PluginKey,
  TextSelection
} from '../../../core/editor';
import { alignTextOffset } from '../markdown/sourceMap';
import { parseMarkdown } from '../markdown/parser';
import { serializeMarkdown } from '../markdown/serializer';
import { editorSchema } from '../schema';
import { isImeComposing } from './imeGuardPlugin';
import { collectMarkSpansInBlock } from './markerRevealPlugin';

export interface RawRange {
  from: number;
  to: number;
  /** `inline`: plain Markdown text replacing a mark span; `heading`: a paragraph with `## ` text. */
  kind: 'inline' | 'heading';
  /** Marks shared by the whole span besides the expanded one (re-applied after parsing). */
  marks: readonly Mark[];
}

export const rawMarkEditKey = new PluginKey<RawRange | null>('rawMarkEdit');

const LEAF = '￼';

export function getRawRange(state: EditorState): RawRange | null {
  return rawMarkEditKey.getState(state) ?? null;
}

/**
 * Expands the formatting at the cursor into editable Markdown text.
 * `prefer` picks a mark by name (`strong`, `link`…) or the heading prefix (`heading`).
 * Returns false when there is nothing to expand.
 */
export function expandMarkSourceAtSelection(view: EditorView, prefer?: string): boolean {
  const state = view.state;
  if (getRawRange(state)) return false;
  const { $from, head } = state.selection;
  const parent = $from.parent;
  if (!parent.isTextblock || parent.type.spec.code) return false;

  const blockStart = $from.start();
  const spans = collectMarkSpansInBlock(parent, blockStart)
    .filter((s) => head >= s.from && head <= s.to)
    .filter((s) => !prefer || prefer === 'heading' || s.mark.type.name === prefer)
    .sort((a, b) => a.to - a.from - (b.to - b.from));

  if (prefer === 'heading' || (spans.length === 0 && parent.type.name === 'heading')) {
    if (parent.type.name !== 'heading') return false;
    return expandHeading(view, $from.before(), parent, head);
  }
  const span = spans[0];
  if (!span) return false;

  const spanContent = parent.cut(span.from - blockStart, span.to - blockStart).content;
  const paragraph = editorSchema.nodes.paragraph.create(null, spanContent);
  const raw = serializeMarkdown(editorSchema.nodes.doc.create(null, paragraph)).replace(/\n+$/, '');
  if (!raw) return false;

  // Marks every node of the span carries, other than the one being expanded.
  let shared: readonly Mark[] | null = null;
  spanContent.forEach((node: DocNode) => {
    const own = node.marks.filter((m: Mark) => m.type !== span.mark.type);
    shared = shared === null ? own : (shared as readonly Mark[]).filter((m: Mark) => m.isInSet(own));
  });
  const marks: readonly Mark[] = shared ?? [];

  const plain = state.doc.textBetween(span.from, span.to, '', LEAF);
  const tr = state.tr.replaceWith(span.from, span.to, editorSchema.text(raw, marks));
  const caret = span.from + alignTextOffset(raw, plain, Math.max(0, head - span.from));
  tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, span.from + raw.length)));
  tr.setMeta(rawMarkEditKey, { from: span.from, to: span.from + raw.length, kind: 'inline', marks });
  view.dispatch(tr);
  return true;
}

function expandHeading(view: EditorView, pos: number, heading: DocNode, head: number): boolean {
  const prefix = `${'#'.repeat(Number(heading.attrs.level) || 1)} `;
  const tr = view.state.tr.setBlockType(pos, pos + heading.nodeSize, editorSchema.nodes.paragraph);
  tr.insertText(prefix, pos + 1);
  const para = tr.doc.resolve(pos).nodeAfter;
  if (!para) return false;
  tr.setSelection(TextSelection.create(tr.doc, head + prefix.length));
  tr.setMeta(rawMarkEditKey, { from: pos, to: pos + para.nodeSize, kind: 'heading', marks: [] });
  view.dispatch(tr);
  return true;
}

/** The transaction that parses the expanded text again and re-applies the formatting. */
function buildCommitTransaction(state: EditorState, range: RawRange): Transaction {
  const tr = state.tr.setMeta(rawMarkEditKey, null);

  if (range.kind === 'heading') {
    const para = state.doc.resolve(range.from).nodeAfter;
    if (para && para.type.name === 'paragraph') {
      const m = /^(#{1,6})[ \t]+/.exec(para.textContent);
      if (m) {
        tr.delete(range.from + 1, range.from + 1 + m[0].length);
        const node = tr.doc.resolve(range.from).nodeAfter;
        if (node) {
          tr.setBlockType(range.from, range.from + node.nodeSize, editorSchema.nodes.heading, {
            level: m[1].length
          });
        }
      }
    }
  } else {
    const text = state.doc.textBetween(range.from, range.to, '\n', LEAF);
    const parsed = text.trim() ? parseMarkdown(text) : null;
    const first = parsed?.firstChild;
    if (parsed && parsed.childCount === 1 && first && first.type.name === 'paragraph') {
      const nodes: DocNode[] = [];
      first.content.forEach((node) => {
        let marks = node.marks;
        for (const m of range.marks) marks = m.addToSet(marks);
        nodes.push(node.mark(marks));
      });
      if (nodes.length > 0) tr.replaceWith(range.from, range.to, nodes);
    }
  }
  return tr;
}

/** Parses the expanded text again and re-applies the formatting. */
export function commitRawRange(view: EditorView): boolean {
  const range = getRawRange(view.state);
  if (!range) return false;
  view.dispatch(buildCommitTransaction(view.state, range));
  return true;
}

/**
 * The document as it will be once the open raw edit is committed. Saving uses this, so the
 * markers being edited are not written as escaped literal text (`\*\*bold\*\*`) and the
 * caret does not have to leave the raw text.
 */
export function docWithRawEditCommitted(state: EditorState): DocNode {
  const range = getRawRange(state);
  return range ? buildCommitTransaction(state, range).doc : state.doc;
}

/** Tracks the expanded range and commits it when the cursor leaves it. */
export function createRawMarkEditPlugin(): Plugin<RawRange | null> {
  let scheduled = false;
  return new Plugin<RawRange | null>({
    key: rawMarkEditKey,
    state: {
      init: () => null,
      apply(tr, value) {
        const meta = tr.getMeta(rawMarkEditKey);
        if (meta !== undefined) return meta as RawRange | null;
        if (!value || !tr.docChanged) return value;
        const from = tr.mapping.map(value.from, -1);
        const to = tr.mapping.map(value.to, 1);
        return to > from ? { ...value, from, to } : null;
      }
    },
    view() {
      return {
        update(view: EditorView) {
          const range = getRawRange(view.state);
          if (!range || scheduled) return;
          const { from, to } = view.state.selection;
          if (from >= range.from && to <= range.to) return;
          scheduled = true;
          // Commit after the current update finishes (and never during IME composition).
          Promise.resolve().then(() => {
            scheduled = false;
            if (view.isDestroyed || isImeComposing(view.state, view)) return;
            const current = getRawRange(view.state);
            if (!current) return;
            const sel = view.state.selection;
            if (sel.from >= current.from && sel.to <= current.to) return;
            commitRawRange(view);
          });
        }
      };
    }
  });
}
