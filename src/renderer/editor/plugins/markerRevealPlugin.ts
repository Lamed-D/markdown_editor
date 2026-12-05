/**
 * @fileoverview Live inline & block Markdown marker reveal/hide plugin.
 *
 * Uses `.pm-md-expand` / `.pm-md-focus` / `.pm-md-meta` classes:
 * - Attaches `.pm-md-focus` to the active block hierarchy.
 * - Inserts `.pm-md-meta` widget decorations (`**`, `*`, `# `, `[](url)`, etc.) only when
 *   the cursor or selection intersects a mark span.
 * - Freezes structural DecorationSet updates while Korean/CJK IME composition is active.
 */

import {
  Decoration,
  DecorationSet,
  DocNode,
  EditorState,
  EditorView,
  keymap,
  Mark,
  NodeSelection,
  Plugin,
  PluginKey
} from '../../../core/editor';
import { isImeComposing, isImeKeyEvent } from './imeGuardPlugin';

export const markerRevealKey = new PluginKey<DecorationSet>('markerReveal');

export interface MarkSpan {
  mark: Mark;
  from: number;
  to: number;
}

const MARK_SYNTAX: Record<string, { open: string; close: (mark: Mark) => string }> = {
  strong: { open: '**', close: () => '**' },
  em: { open: '*', close: () => '*' },
  underline: { open: '<u>', close: () => '</u>' },
  code: { open: '`', close: () => '`' },
  strike: { open: '~~', close: () => '~~' },
  highlight: { open: '==', close: () => '==' },
  sup: { open: '^', close: () => '^' },
  sub: { open: '~', close: () => '~' },
  link: {
    open: '[',
    close: (mark) => `](${String(mark.attrs.href ?? '')}${mark.attrs.title ? ` "${String(mark.attrs.title)}"` : ''})`
  }
};

function createMetaWidget(text: string, extraClass: string, attrs?: Record<string, string>): HTMLElement {
  const span = document.createElement('span');
  span.className = `pm-md-meta ${extraClass}`;
  span.textContent = text;
  span.setAttribute('aria-hidden', 'true');
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      span.setAttribute(k, v);
    }
  }
  return span;
}

/** Contiguous runs of each Markdown-expressible mark inside a text block (absolute positions). */
export function collectMarkSpansInBlock(block: DocNode, blockContentStart: number): MarkSpan[] {
  const active = new Map<Mark, MarkSpan>();
  const finished: MarkSpan[] = [];

  block.forEach((child, offset) => {
    const childFrom = blockContentStart + offset;
    const childTo = childFrom + child.nodeSize;

    // Close marks no longer present on this child
    for (const [mark, span] of Array.from(active.entries())) {
      if (!mark.isInSet(child.marks)) {
        finished.push(span);
        active.delete(mark);
      }
    }

    // Extend or start marks on this child
    for (const mark of child.marks) {
      if (!MARK_SYNTAX[mark.type.name]) continue;
      let matched: MarkSpan | undefined;
      for (const [activeMark, span] of active.entries()) {
        if (activeMark.eq(mark)) {
          matched = span;
          break;
        }
      }
      if (matched) {
        matched.to = childTo;
      } else {
        active.set(mark, { mark, from: childFrom, to: childTo });
      }
    }
  });

  for (const span of active.values()) {
    finished.push(span);
  }
  return finished;
}

function selectionTouchesSpan(selFrom: number, selTo: number, spanFrom: number, spanTo: number): boolean {
  if (selFrom === selTo) {
    return selFrom >= spanFrom && selFrom <= spanTo;
  }
  return selFrom <= spanTo && selTo >= spanFrom;
}

export function buildMarkerDecorations(state: EditorState): DecorationSet {
  const decorations: Decoration[] = [];
  const { selection, doc } = state;
  const selFrom = selection.from;
  const selTo = selection.to;
  const $from = selection.$from;

  // 1. Add .pm-md-focus to active block(s) and reveal block prefix syntax (e.g. '# ' for headings)
  if (selection instanceof NodeSelection) {
    const node = selection.node;
    decorations.push(
      Decoration.node(selection.from, selection.to, { class: 'pm-md-focus pm-md-expand' })
    );
    if (node.type.name === 'heading') {
      const prefix = `${'#'.repeat(Number(node.attrs.level) || 1)} `;
      decorations.push(
        Decoration.widget(
          selection.from + 1,
          () => createMetaWidget(prefix, 'pm-md-blockmeta pm-md-before', { 'data-mark': 'heading' }),
          {
            side: -1,
            ignoreSelection: true,
            key: `heading-meta-${selection.from}-${node.attrs.level}`
          }
        )
      );
    }
  } else {
    // Mark direct textblock and container ancestor (blockquote/table/list) with .pm-md-focus
    for (let d = $from.depth; d >= 1; d--) {
      const node = $from.node(d);
      const pos = $from.before(d);
      const end = pos + node.nodeSize;
      decorations.push(Decoration.node(pos, end, { class: 'pm-md-focus' }));

      if (node.type.name === 'heading') {
        const level = Number(node.attrs.level) || 1;
        const prefix = `${'#'.repeat(level)} `;
        decorations.push(
          Decoration.widget(
            pos + 1,
            () => createMetaWidget(prefix, 'pm-md-blockmeta pm-md-before', { 'data-mark': 'heading' }),
            {
              side: -1,
              ignoreSelection: true,
              key: `heading-meta-${pos}-${level}`
            }
          )
        );
      } else if (node.type.name === 'footnote_def') {
        const label = String(node.attrs.label ?? '1');
        const prefix = `[^${label}]: `;
        decorations.push(
          Decoration.widget(pos + 1, () => createMetaWidget(prefix, 'pm-md-blockmeta pm-md-before'), {
            side: -1,
            ignoreSelection: true,
            key: `footnote-meta-${pos}-${label}`
          })
        );
      }
    }
  }

  // 2. Inspect textblocks touched by selection and reveal inline mark markers (.pm-md-before / .pm-md-after)
  doc.nodesBetween(selFrom, selTo, (node, pos) => {
    if (!node.isTextblock || node.type.spec.code) return true;

    const contentStart = pos + 1;
    const spans = collectMarkSpansInBlock(node, contentStart);

    for (const span of spans) {
      if (!selectionTouchesSpan(selFrom, selTo, span.from, span.to)) continue;
      const spec = MARK_SYNTAX[span.mark.type.name];
      if (!spec) continue;

      const closeText = spec.close(span.mark);
      const markName = span.mark.type.name;

      decorations.push(
        Decoration.inline(span.from, span.to, { class: 'pm-md-expand' })
      );

      decorations.push(
        Decoration.widget(
          span.from,
          () => createMetaWidget(spec.open, `pm-md-before pm-md-before-${markName}`, { 'data-mark': markName }),
          {
            side: -1,
            ignoreSelection: true,
            key: `meta-open-${markName}-${span.from}`
          }
        )
      );

      decorations.push(
        Decoration.widget(
          span.to,
          () =>
            createMetaWidget(closeText, `pm-md-after pm-md-after-${markName}`, {
              'data-mark': markName,
              ...(markName === 'link' ? { 'data-link-from': String(span.from), 'data-link-to': String(span.to) } : {})
            }),
          {
            side: 1,
            ignoreSelection: true,
            key: `meta-close-${markName}-${span.to}-${closeText}`
          }
        )
      );
    }

    return false;
  });

  return DecorationSet.create(doc, decorations);
}

/**
 * marker show/hide plugin.
 * Freezes structural DecorationSet mutations while IME composition is active (view.composing or imeGuard)
 * to prevent Chromium from breaking Hangul composition.
 */
export function createMarkerRevealPlugin(
  onEditLink?: (view: EditorView, from: number, to: number) => void,
  /** Clicking a marker (`**`, `[`, `## `…) makes that formatting editable as Markdown text. */
  onEditMark?: (view: EditorView, mark: string) => boolean
): Plugin<DecorationSet> {
  let activeView: EditorView | null = null;
  /**
   * Markers and the focused-block hints only show while the editor has focus. A document that was
   * just opened (caret at the start, nobody typing) therefore shows no `# ` / h1 hint on its first
   * heading.
   */
  let editorFocused = false;
  /**
   * The primary mouse button is held on the editor (a click or a drag selection in progress).
   * Markers stay as they are until it is released: showing or hiding one redraws the block
   * under the pointer, and the browser then drops the selection it is dragging, so a drag
   * that reached a code span or bold text stopped there.
   */
  let mouseSelecting = false;

  return new Plugin<DecorationSet>({
    key: markerRevealKey,
    state: {
      init(_config, state) {
        return buildMarkerDecorations(state);
      },
      apply(tr, prev, _oldState, newState) {
        if (isImeComposing(newState, activeView) || (mouseSelecting && !tr.docChanged)) {
          return prev.map(tr.mapping, tr.doc);
        }
        return buildMarkerDecorations(newState);
      }
    },
    view(editorView) {
      activeView = editorView;
      editorFocused = editorView.dom.contains(document.activeElement);
      let timer: number | null = null;
      const sync = () => {
        if (timer !== null) window.clearTimeout(timer);
        // After the click that moved focus has placed the caret (re-rendering during mousedown
        // would disturb it).
        timer = window.setTimeout(() => {
          timer = null;
          const view = activeView;
          // A drag that starts with the click that gives focus: the release picks the focus up.
          if (!view || view.isDestroyed || mouseSelecting) return;
          const focused = view.dom.contains(document.activeElement);
          if (focused === editorFocused || isImeComposing(view.state, view)) return;
          editorFocused = focused;
          view.dispatch(view.state.tr.setMeta(markerRevealKey, 'focus'));
        }, 0);
      };
      // focus / blur in the capture phase also cover descendants (node view editors) and environments without focusin.
      const focusEvents = ['focusin', 'focusout'] as const;
      for (const type of focusEvents) editorView.dom.addEventListener(type, sync);
      editorView.dom.addEventListener('focus', sync, true);
      editorView.dom.addEventListener('blur', sync, true);

      const onMouseDown = (e: MouseEvent) => {
        if (e.button === 0) mouseSelecting = true;
      };
      const endMouseSelection = () => {
        if (!mouseSelecting) return;
        mouseSelecting = false;
        const view = activeView;
        if (!view || view.isDestroyed || isImeComposing(view.state, view)) return;
        editorFocused = view.dom.contains(document.activeElement);
        // The caret the click placed may not have reached the state yet (its selectionchange
        // comes later when the button is released quickly): re-rendering would undo it.
        view.readDomSelection();
        view.dispatch(view.state.tr.setMeta(markerRevealKey, 'mouseup'));
      };
      // A release outside the window is not always reported: a move with no button held ends it too.
      const onMouseMove = (e: MouseEvent) => {
        if (mouseSelecting && (e.buttons & 1) === 0) endMouseSelection();
      };
      editorView.dom.addEventListener('mousedown', onMouseDown);
      window.addEventListener('mouseup', endMouseSelection);
      window.addEventListener('mousemove', onMouseMove);
      return {
        update(view) {
          activeView = view;
        },
        destroy() {
          if (timer !== null) window.clearTimeout(timer);
          for (const type of focusEvents) editorView.dom.removeEventListener(type, sync);
          editorView.dom.removeEventListener('focus', sync, true);
          editorView.dom.removeEventListener('blur', sync, true);
          editorView.dom.removeEventListener('mousedown', onMouseDown);
          window.removeEventListener('mouseup', endMouseSelection);
          window.removeEventListener('mousemove', onMouseMove);
          activeView = null;
        }
      };
    },
    props: {
      decorations(state) {
        return editorFocused ? markerRevealKey.getState(state) : DecorationSet.create(state.doc, []);
      },
      handleClick(view, _pos, event) {
        const target = event.target as HTMLElement | null;
        const linkMeta = target?.closest('.pm-md-after-link') as HTMLElement | null;
        if (linkMeta && onEditLink) {
          const from = Number(linkMeta.dataset.linkFrom);
          const to = Number(linkMeta.dataset.linkTo);
          if (!Number.isNaN(from) && !Number.isNaN(to)) {
            onEditLink(view, from, to);
            return true;
          }
        }
        const meta = target?.closest('.pm-md-meta[data-mark]') as HTMLElement | null;
        if (meta && onEditMark && view.editable) {
          return onEditMark(view, meta.dataset.mark ?? '');
        }
        return false;
      }
    }
  });
}

/**
 * boundary Backspace behavior:
 * - Backspace at start of a heading downgrades it to a paragraph.
 * - Backspace at the exact closing edge of an inline mark (if desired via Shift+Backspace or empty)
 *   is supported cleanly without interfering with Hangul IME.
 */
export function createMarkerBoundaryKeymap(): Plugin {
  return keymap({
    Backspace(state, dispatch, view) {
      if (view && isImeComposing(state, view)) return false;
      const { selection } = state;
      if (!selection.empty) return false;
      const { $from } = selection;

      // Downgrade heading -> paragraph at offset 0
      if ($from.parent.type.name === 'heading' && $from.parentOffset === 0) {
        if (dispatch) {
          const pos = $from.before();
          const tr = state.tr.setBlockType(pos, pos + $from.parent.nodeSize, state.schema.nodes.paragraph);
          dispatch(tr.scrollIntoView());
        }
        return true;
      }

      return false;
    },
    'Shift-Backspace'(state, dispatch, view) {
      if (view && isImeComposing(state, view)) return false;
      const { selection } = state;
      if (!selection.empty) return false;
      const { $from } = selection;
      const activeMarks = $from.marks();
      if (activeMarks.length === 0) return false;

      // Unwrap innermost mark at cursor across its contiguous span
      const targetMark = activeMarks[activeMarks.length - 1];
      const blockStart = $from.start();
      const spans = collectMarkSpansInBlock($from.parent, blockStart);
      const hit = spans.find((s) => s.mark.eq(targetMark) && selection.from >= s.from && selection.from <= s.to);
      if (!hit) return false;

      if (dispatch) {
        dispatch(state.tr.removeMark(hit.from, hit.to, targetMark).scrollIntoView());
      }
      return true;
    }
  });
}

export function guardedKeyDown(event: KeyboardEvent): boolean {
  return isImeKeyEvent(event);
}
