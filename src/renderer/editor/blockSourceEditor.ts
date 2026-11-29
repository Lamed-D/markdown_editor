/**
 * @fileoverview "Edit block source": edits one block's Markdown in a small CodeMirror panel shown
 * in place of the block, without switching the whole document to source mode.
 *
 * The panel lives in the scroll container (outside the editor DOM, so the editor core never sees
 * its key events). The block is hidden and reserves the panel's height while editing. Applying
 * re-parses the snippet and replaces the block in one undoable transaction.
 */

import { history as cmHistory, historyKeymap } from '@codemirror/commands';
import { appDefaultKeymap } from './cmKeymaps';
import { markdown as cmMarkdown } from '@codemirror/lang-markdown';
import { EditorState as CMState } from '@codemirror/state';
import { EditorView as CMView, keymap as cmKeymap } from '@codemirror/view';
import { t } from '../../shared/i18n';
import {
  type DocNode,
  type EditorState,
  type EditorView,
  NodeSelection,
  TextSelection
} from '../../core/editor';
import { parseMarkdown } from './markdown/parser';
import { serializeMarkdown } from './markdown/serializer';
import { editorSchema } from './schema';

export interface BlockSourceTarget {
  pos: number;
  node: DocNode;
}

/**
 * The block to edit: the node at `pos` when given, a selected block node, the table around the
 * cursor, or else the top-level block holding the cursor.
 */
export function findBlockSourceTarget(state: EditorState, pos?: number): BlockSourceTarget | null {
  const { doc } = state;
  if (typeof pos === 'number') {
    const node = doc.resolve(pos).nodeAfter;
    // A block, or an inline leaf such as an image or footnote reference.
    return node && (node.isBlock || (node.isInline && !node.isText)) ? { pos, node } : null;
  }
  const sel = state.selection;
  if (sel instanceof NodeSelection && sel.node.isBlock) return { pos: sel.from, node: sel.node };
  const $from = sel.$from;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === 'table') return { pos: $from.before(d), node: $from.node(d) };
  }
  if ($from.depth >= 1) return { pos: $from.before(1), node: $from.node(1) };
  const after = doc.resolve($from.pos).nodeAfter;
  return after && after.isBlock ? { pos: $from.pos, node: after } : null;
}

/** Markdown source of a single block (or of an inline node such as an image). */
export function blockToMarkdown(node: DocNode): string {
  const wrapped = node.isInline ? editorSchema.nodes.paragraph.create(null, node) : node;
  return serializeMarkdown(editorSchema.nodes.doc.create(null, wrapped)).replace(/\n+$/, '');
}

/**
 * Replaces an inline node with the inline content parsed from `markdown` (deleted when empty).
 * Returns false when the node is gone or the Markdown is not a single paragraph.
 */
export function replaceInlineWithMarkdown(view: EditorView, target: BlockSourceTarget, markdown: string): boolean {
  const { doc } = view.state;
  const current = doc.resolve(target.pos).nodeAfter;
  if (!current || !(current === target.node || current.eq(target.node))) return false;
  const end = target.pos + current.nodeSize;
  if (!markdown.trim()) {
    view.dispatch(view.state.tr.delete(target.pos, end));
    return true;
  }
  const parsed = parseMarkdown(markdown);
  const para = parsed.firstChild;
  if (parsed.childCount !== 1 || !para || para.type.name !== 'paragraph') return false;
  const nodes: DocNode[] = [];
  para.content.forEach((child) => nodes.push(child));
  const tr = view.state.tr.replaceWith(target.pos, end, nodes);
  const size = nodes.reduce((sum, n) => sum + n.nodeSize, 0);
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(target.pos + size, tr.doc.content.size))));
  view.dispatch(tr);
  return true;
}

/**
 * Replaces the target block with the blocks parsed from `markdown` (an empty paragraph when it
 * is empty). Returns false when the block is no longer in the document.
 */
export function replaceBlockWithMarkdown(view: EditorView, target: BlockSourceTarget, markdown: string): boolean {
  const { doc } = view.state;
  let pos = target.pos;
  const current = doc.resolve(pos).nodeAfter;
  if (!current || !(current === target.node || current.eq(target.node))) {
    // The document changed meanwhile: look for the same block among the top-level blocks.
    let found = -1;
    doc.forEach((child, offset) => {
      if (found < 0 && child.eq(target.node)) found = offset;
    });
    if (found < 0) return false;
    pos = found;
  }
  const node = doc.resolve(pos).nodeAfter!;
  const parsed = markdown.trim() ? parseMarkdown(markdown) : null;
  const content =
    parsed && parsed.childCount > 0 ? parsed.content : editorSchema.nodes.paragraph.create();
  const tr = view.state.tr.replaceWith(pos, pos + node.nodeSize, content);
  const caret = Math.min(pos + 1, tr.doc.content.size);
  tr.setSelection(TextSelection.near(tr.doc.resolve(caret)));
  view.dispatch(tr);
  return true;
}

interface OpenPanel {
  close: (apply: boolean) => void;
}

let activePanel: OpenPanel | null = null;

export function isBlockSourceEditorOpen(): boolean {
  return activePanel !== null;
}

/** Closes an open panel (applying or discarding its edits). */
export function closeBlockSourceEditor(apply = false): void {
  activePanel?.close(apply);
}

/**
 * Opens the source panel for `target` (or the block at the cursor). `container` is the element
 * the panel is positioned in; it scrolls with the document. Returns false when nothing to edit.
 */
export function openBlockSourceEditor(
  view: EditorView,
  container: HTMLElement,
  target: BlockSourceTarget | null = findBlockSourceTarget(view.state)
): boolean {
  closeBlockSourceEditor(false);
  if (!target || !view.editable) return false;
  const blockDom = view.nodeDOM(target.pos);
  if (!(blockDom instanceof HTMLElement)) return false;

  const original = blockToMarkdown(target.node);
  const panel = document.createElement('div');
  panel.className = 'pm-block-source';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', t('blockSource.title'));

  const header = document.createElement('div');
  header.className = 'pm-block-source-header';
  const title = document.createElement('span');
  title.className = 'pm-block-source-title';
  title.textContent = t('blockSource.title');
  const hint = document.createElement('span');
  hint.className = 'pm-block-source-hint';
  hint.textContent = t('blockSource.hint');
  const applyBtn = document.createElement('button');
  applyBtn.type = 'button';
  applyBtn.className = 'pm-block-source-btn is-primary';
  applyBtn.textContent = t('blockSource.apply');
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'pm-block-source-btn';
  cancelBtn.textContent = t('blockSource.cancel');
  header.append(title, hint, cancelBtn, applyBtn);

  const host = document.createElement('div');
  host.className = 'pm-block-source-editor';
  panel.append(header, host);

  // Position over the block, in the container's scrolled content coordinates.
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  // Blocks are covered by the panel; inline nodes (images, footnote refs) keep showing and get
  // the panel right below them, overlaying the text after.
  const inline = target.node.isInline;
  const place = () => {
    const c = container.getBoundingClientRect();
    const b = blockDom.getBoundingClientRect();
    // Full text-column width, so narrow blocks (small tables, rules) still get a usable editor.
    const column = view.dom.getBoundingClientRect();
    const top = inline ? b.bottom + 4 : b.top;
    panel.style.top = `${top - c.top + container.scrollTop}px`;
    panel.style.left = `${column.left - c.left + container.scrollLeft}px`;
    panel.style.width = `${Math.max(320, column.width)}px`;
  };
  place();
  container.appendChild(panel);

  const prevMinHeight = blockDom.style.minHeight;
  if (!inline) blockDom.classList.add('pm-block-source-hidden');
  const reserve = () => {
    if (!inline) blockDom.style.minHeight = `${panel.offsetHeight}px`;
  };
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(reserve) : null;
  resizeObserver?.observe(panel);

  // Clicking anywhere outside the panel closes it and keeps the edits (like the math editor on blur).
  const onOutsidePointer = (event: Event) => {
    if (event.target instanceof Node && panel.contains(event.target)) return;
    close(true);
  };

  let closed = false;
  const close = (apply: boolean) => {
    if (closed) return;
    closed = true;
    document.removeEventListener('mousedown', onOutsidePointer, true);
    const md = cm.state.doc.toString();
    resizeObserver?.disconnect();
    cm.destroy();
    panel.remove();
    if (!inline) {
      blockDom.classList.remove('pm-block-source-hidden');
      blockDom.style.minHeight = prevMinHeight;
    }
    activePanel = null;
    if (apply && md !== original && !view.isDestroyed) {
      if (inline) replaceInlineWithMarkdown(view, target, md);
      else replaceBlockWithMarkdown(view, target, md);
    }
    if (!view.isDestroyed) view.focus();
  };

  const cm = new CMView({
    parent: host,
    state: CMState.create({
      doc: original,
      selection: { anchor: original.length },
      extensions: [
        cmMarkdown(),
        cmHistory(),
        CMView.lineWrapping,
        cmKeymap.of([
          { key: 'Mod-Enter', run: () => (close(true), true) },
          { key: 'Escape', run: () => (close(false), true) },
          ...historyKeymap,
          ...appDefaultKeymap
        ])
      ]
    })
  });

  applyBtn.addEventListener('mousedown', (e) => e.preventDefault());
  cancelBtn.addEventListener('mousedown', (e) => e.preventDefault());
  applyBtn.addEventListener('click', () => close(true));
  cancelBtn.addEventListener('click', () => close(false));
  // Keep window-level shortcuts (Ctrl+/ source toggle etc.) from acting while typing here.
  panel.addEventListener('keydown', (e) => e.stopPropagation());

  reserve();
  place();
  cm.focus();
  // Registered after the opening click/double-click has finished its own mouse events.
  window.setTimeout(() => {
    if (!closed) document.addEventListener('mousedown', onOutsidePointer, true);
  }, 0);
  activePanel = { close };
  return true;
}
