/**
 * @fileoverview Main editor assembly: wires our self-implemented document engine,
 * Markdown parser/serializer, marker reveal & IME guard plugins,
 * specialized NodeViews (CodeMirror 6, MathJax 4, Table, Image, TOC, Front Matter),
 * and smart Markdown copy/paste.
 */

import { t, type MessageKey } from '../../shared/i18n';
import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  baseKeymap,
  chainCommands,
  Decoration,
  DecorationSet,
  columnResizing,
  deleteColumn,
  deleteRow,
  deleteTable,
  dropCursor,
  EditorState,
  EditorView,
  exitCode,
  gapCursor,
  goToNextCell,
  history,
  keymap,
  liftListItem,
  moveColumnLeft,
  moveColumnRight,
  moveRowDown,
  moveRowUp,
  Plugin,
  redo,
  Selection,
  sinkListItem,
  splitListItem,
  tableEditing,
  TextSelection,
  toggleMark,
  type Transaction,
  undo,
  wrapIn,
  wrapInList
} from '../../core/editor';
import { extractFrontMatterProperty } from '../../shared/htmlSanitize';
import type { AppSettings, TextReplacementRule } from '../../shared/settings';
import { parseDocument, parseMarkdown } from './markdown/parser';
import { serializeDocument, serializeMarkdown } from './markdown/serializer';
import { setPreserveSingleLineBreak, sourceSnapshotOf } from '../../core/markdown';
import { clearMathCache, resetMathNumbers, setMathAutoNumbering } from './math/mathjaxEngine';
import {
  CodeBlockView,
  enterCodeBlockFromOutside,
  setCodeLineNumberMode,
  setDiagramsRenderEnabled
} from './nodeviews/codeBlockView';
import { FrontMatterView } from './nodeviews/frontMatterView';
import { HtmlBlockView, HtmlInlineView, setInlineHtmlRenderEnabled } from './nodeviews/htmlView';
import { ImageView } from './nodeviews/imageView';
import { InlineMathView, MathBlockView } from './nodeviews/mathView';
import { createTableToolbarPlugin } from './nodeviews/tableToolbar';
import { extractHeadings, TocView, type HeadingItem } from './nodeviews/tocView';
import { createImeGuardPlugin, isImeComposing } from './plugins/imeGuardPlugin';
import { createMarkdownInputRules, createTaskCheckboxPlugin } from './plugins/inputRules';
import { createMarkerBoundaryKeymap, createMarkerRevealPlugin } from './plugins/markerRevealPlugin';
import {
  createRawMarkEditPlugin,
  docWithRawEditCommitted,
  expandMarkSourceAtSelection
} from './plugins/rawMarkEditPlugin';
import { createImageAlignPlugin } from './plugins/imageAlignPlugin';
import { createSourceSnapshotPlugin, getSourceSnapshot, sourceSnapshotKey } from './plugins/sourceSnapshotPlugin';
import { findBlockSourceTarget, openBlockSourceEditor } from './blockSourceEditor';
import { createSearchPlugin } from './plugins/searchPlugin';
import { editorSchema } from './schema';

export interface DocumentStats {
  words: number;
  chars: number;
  charsNoSpace: number;
  lines: number;
  minutes: number;
  seconds: number;
  selectedWords: number;
  selectedChars: number;
  selectedLines: number;
}

export interface MarkdownEditorController {
  view: EditorView;
  getMarkdown: () => string;
  setMarkdown: (md: string) => void;
  /** Replaces the whole document as one undoable edit (restoring a saved version). */
  replaceMarkdown: (md: string) => void;
  getStats: () => DocumentStats;
  getHeadings: () => HeadingItem[];
  scrollToPos: (pos: number) => void;
  /**
   * Text position shown at the top of the scroll container and its distance (px) from the
   * container's top edge — used to keep the same spot in view when switching to source mode.
   */
  getViewportAnchor: () => { pos: number; offsetPx: number } | null;
  /** Scrolls so that `pos` sits `offsetPx` below the scroll container's top edge. */
  scrollPosToOffset: (pos: number, offsetPx: number) => void;
  /** Places a collapsed cursor near `pos` (and focuses the editor unless `focus` is false). */
  setCursor: (pos: number, focus?: boolean) => void;
  insertTable: (rows?: number, cols?: number) => void;
  insertImageFromSource: (payload: { src?: string; dataUrl?: string; alt?: string }) => Promise<void>;
  applyFormatCommand: (command: string) => void;
  applySettings: (settings: AppSettings) => void;
  setReadOnly: (readonly: boolean) => void;
  setFocusMode: (enabled: boolean) => void;
  setTypewriterMode: (enabled: boolean) => void;
  /** Current immutable editor state (kept per tab so undo history survives tab switches). */
  getState: () => EditorState;
  /** Restores a previously captured state (same plugin set) without losing its history. */
  setState: (state: EditorState) => void;
  /** Markdown of the current selection (empty string when nothing is selected). */
  getSelectionMarkdown: () => string;
  /** Plain text of the current selection. */
  getSelectionText: () => string;
  /** Runs a editing action from the Edit/Paragraph/Format menus. Returns text to copy when relevant. */
  runAction: (action: EditorAction, arg?: unknown) => string | null;
  /** Inserts plain text at the cursor without Markdown interpretation. */
  insertPlainText: (text: string) => void;
  /** Inserts (or applies to the selection) a link with the given URL (문단 → 링크 참조). */
  insertLink: (payload: { text?: string; href: string; title?: string }) => void;
  /** Moves the caret to the viewport point unless it already falls inside the selection. */
  placeCursorAtCoords: (x: number, y: number) => void;
  /** Describes the right-clicked spot so the context menu can show matching items. */
  getContextInfo: (target?: Element | null) => EditorContextInfo;
  /** Deletes the block node starting at `pos` (code/table/quote/list/math...). */
  deleteBlockAt: (pos: number) => void;
  /** Updates attributes of the image node at `pos` (zoom, syntax). */
  setImageAttrs: (pos: number, attrs: Record<string, unknown>) => void;
  /** Removes the image node at `pos`. */
  deleteImageAt: (pos: number) => void;
  destroy: () => void;
}

/** Block types the context menu can delete as a whole ("Delete {block}") → message key of the block name. */
export const DELETABLE_BLOCK_LABELS: Record<string, MessageKey> = {
  code_block: 'block.codeBlock',
  math_block: 'block.mathBlock',
  html_block: 'block.htmlBlock',
  table: 'block.table',
  blockquote: 'block.blockquote',
  callout: 'block.callout',
  bullet_list: 'block.list',
  ordered_list: 'block.list',
  task_list: 'block.taskList',
  toc: 'block.toc',
  front_matter: 'block.frontMatter'
};

export interface EditorContextInfo {
  readOnly: boolean;
  hasSelection: boolean;
  /** Mark names active at the caret / selection start (strong, em, code, link...). */
  marks: string[];
  /** Type name of the block holding the caret or clicked node (paragraph, heading, code_block...). */
  blockType: string;
  headingLevel: number;
  inTable: boolean;
  /** Table around the caret is serialized with aligned columns. */
  tablePretty: boolean;
  inCodeBlock: boolean;
  inMath: boolean;
  inList: boolean;
  listType: 'bullet_list' | 'ordered_list' | 'task_list' | null;
  inQuote: boolean;
  /** Innermost deletable block around the caret / clicked node. */
  outerBlock: { name: string; label: string; pos: number } | null;
  image: {
    pos: number;
    src: string;
    zoom: string | null;
    useHtml: boolean;
    /** 'left' | 'center' | 'right', or null for the default (centered when alone in a paragraph). */
    align: string | null;
  } | null;
  linkHref: string | null;
}

export type EditorAction =
  | 'undo'
  | 'redo'
  | 'select'
  | 'delete'
  | 'jump'
  | 'task'
  | 'listIndent'
  | 'insertParagraph'
  | 'insertFootnote'
  | 'insertComment'
  | 'copyCodeContent'
  | 'copyTable'
  /** Edit the Markdown of the block at the cursor (or at `arg` = block position) in place. */
  | 'editBlockSource'
  /** Show the formatting at the cursor as editable Markdown (`**bold**`, `## heading`). */
  | 'editMarkSource';

/** Absolute [from, to) range of a word or sentence around `pos` inside its textblock. */
export function findTextUnitRange(
  state: EditorState,
  unit: 'word' | 'sentence',
  pos = state.selection.from
): { from: number; to: number } | null {
  const $pos = state.doc.resolve(pos);
  const parent = $pos.parent;
  if (!parent.isTextblock) return null;
  const start = $pos.start();
  const end = $pos.end();
  // One character per leaf (image, math, break) keeps offsets aligned with document positions
  const text = state.doc.textBetween(start, end, '', '\uFFFC');
  const offset = Math.max(0, Math.min(text.length, pos - start));
  if (unit === 'word') {
    const isWordChar = (ch: string | undefined) => Boolean(ch && /[\p{L}\p{N}_]/u.test(ch));
    let a = offset;
    let b = offset;
    while (a > 0 && isWordChar(text[a - 1])) a--;
    while (b < text.length && isWordChar(text[b])) b++;
    if (a === b) return null;
    return { from: start + a, to: start + b };
  }
  const isTerminator = (i: number) =>
    /[.!?。！？\uFFFC]/.test(text[i] ?? '') && (i + 1 >= text.length || /[\s\uFFFC]/.test(text[i + 1]));
  let a = offset;
  while (a > 0 && !isTerminator(a - 1)) a--;
  while (a < text.length && /\s/.test(text[a])) a++;
  let b = offset;
  while (b < text.length && !isTerminator(b)) b++;
  if (b < text.length) b++;
  if (a >= b) return { from: start, to: end };
  return { from: start + a, to: start + b };
}

/** Range of contiguous inline content sharing a mark with the cursor . */
export function findStyledScopeRange(state: EditorState): { from: number; to: number } | null {
  const { $from } = state.selection;
  const parent = $from.parent;
  if (!parent.isTextblock) return null;
  const start = $from.start();
  const pos = $from.pos;
  const marks = $from.marks().length > 0 ? $from.marks() : ($from.nodeAfter?.marks ?? []);
  if (marks.length === 0) return null;
  // Prefer a link mark, otherwise the first active mark
  const mark = marks.find((m) => m.type.name === 'link') ?? marks[0];
  const children: Array<{ from: number; to: number; has: boolean }> = [];
  parent.forEach((child, offset) => {
    children.push({ from: start + offset, to: start + offset + child.nodeSize, has: mark.isInSet(child.marks) });
  });
  const idx = children.findIndex((c) => c.has && c.from <= pos && pos <= c.to);
  if (idx === -1) return null;
  let a = idx;
  let b = idx;
  while (a > 0 && children[a - 1].has) a--;
  while (b < children.length - 1 && children[b + 1].has) b++;
  return { from: children[a].from, to: children[b].to };
}

function setHeadingLevel(level: number) {
  return (state: EditorState, dispatch?: (tr: Transaction) => void): boolean => {
    const { $from } = state.selection;
    const pos = $from.before();
    const node = $from.parent;
    if (node.type.name === 'heading' && node.attrs.level === level) {
      if (dispatch) {
        dispatch(state.tr.setBlockType(pos, pos + node.nodeSize, editorSchema.nodes.paragraph));
      }
      return true;
    }
    if (dispatch) {
      dispatch(state.tr.setBlockType(pos, pos + node.nodeSize, editorSchema.nodes.heading, { level }));
    }
    return true;
  };
}

function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\w\u3131-\u318e\uac00-\ud7a3\s-]/g, '')
    .replace(/\s+/g, '-');
}

function openLinkEditorPopover(view: EditorView, from: number, to: number): void {
  const existing = document.getElementById('pm-link-popover');
  existing?.remove();

  let currentHref = '';
  view.state.doc.nodesBetween(from, to, (node) => {
    const linkMark = node.marks.find((m) => m.type.name === 'link');
    if (linkMark) currentHref = String(linkMark.attrs.href ?? '');
  });

  const coords = view.coordsAtPos(to);
  const pop = document.createElement('div');
  pop.id = 'pm-link-popover';
  pop.className = 'pm-link-popover';
  pop.style.left = `${Math.max(8, coords.left + window.scrollX - 120)}px`;
  pop.style.top = `${coords.bottom + window.scrollY + 6}px`;

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'pm-link-popover-input';
  input.placeholder = 'https://example.com';
  input.value = currentHref;

  const applyBtn = document.createElement('button');
  applyBtn.type = 'button';
  applyBtn.className = 'pm-link-popover-btn';
  applyBtn.textContent = t('link.apply');

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'pm-link-popover-btn pm-link-popover-remove';
  removeBtn.textContent = t('link.remove');

  pop.append(input, applyBtn, removeBtn);
  document.body.appendChild(pop);
  input.focus();
  input.select();

  // Closing by any route (apply, remove, Esc, outside click) also drops the outside-click listener
  let onDocDown: ((e: MouseEvent) => void) | null = null;
  const cleanup = () => {
    pop.remove();
    if (onDocDown) document.removeEventListener('mousedown', onDocDown);
    onDocDown = null;
  };

  const apply = () => {
    const href = input.value.trim();
    const tr = view.state.tr.removeMark(from, to, editorSchema.marks.link);
    if (href) {
      tr.addMark(from, to, editorSchema.marks.link.create({ href, title: '' }));
    }
    view.dispatch(tr);
    cleanup();
    view.focus();
  };

  applyBtn.addEventListener('click', apply);
  removeBtn.addEventListener('click', () => {
    view.dispatch(view.state.tr.removeMark(from, to, editorSchema.marks.link));
    cleanup();
    view.focus();
  });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      apply();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cleanup();
      view.focus();
    }
  });
  setTimeout(() => {
    if (!pop.isConnected) return;
    onDocDown = (e: MouseEvent) => {
      if (!pop.contains(e.target as Node)) cleanup();
    };
    document.addEventListener('mousedown', onDocDown);
  }, 0);
}

/** Ctrl+K with no selection: inserts placeholder link text and opens the URL editor on it. */
function insertEmptyLink(view: EditorView): void {
  const { from, to } = view.state.selection;
  const label = t('template.linkText');
  const tr = view.state.tr.insertText(label, from, to);
  tr.addMark(from, from + label.length, editorSchema.marks.link.create({ href: '', title: '' }));
  tr.setSelection(TextSelection.create(tr.doc, from, from + label.length));
  view.dispatch(tr.scrollIntoView());
  openLinkEditorPopover(view, from, from + label.length);
}

/** Shows every hard line break as a faint `<br/>` marker when enabled (공백 및 줄바꿈 → <br/> 표시). */
function createVisibleBrPlugin(isEnabled: () => boolean): Plugin {
  return new Plugin({
    props: {
      decorations(state) {
        if (!isEnabled()) return null;
        const decos: Decoration[] = [];
        state.doc.descendants((node, pos) => {
          if (node.type.name === 'hard_break') {
            decos.push(
              Decoration.widget(pos, () => {
                const el = document.createElement('span');
                el.className = 'pm-br-marker';
                el.textContent = '<br/>';
                el.contentEditable = 'false';
                return el;
              })
            );
          }
          return true;
        });
        return decos.length ? DecorationSet.create(state.doc, decos) : null;
      }
    }
  });
}

function buildEditorKeymap(): Plugin {
  return keymap({
    // Always claim the key, even with nothing to undo: otherwise the browser's native
    // contenteditable undo runs and edits the DOM behind the model's back.
    'Mod-z': (state, dispatch) => (undo(state, dispatch), true),
    'Mod-y': (state, dispatch) => (redo(state, dispatch), true),
    'Mod-Shift-z': (state, dispatch) => (redo(state, dispatch), true),
    'Mod-b': toggleMark(editorSchema.marks.strong),
    'Mod-i': toggleMark(editorSchema.marks.em),
    'Mod-u': toggleMark(editorSchema.marks.underline),
    'Mod-`': toggleMark(editorSchema.marks.code),
    'Alt-Shift-5': toggleMark(editorSchema.marks.strike),
    'Mod-Shift-h': toggleMark(editorSchema.marks.highlight),
    'Mod-k': (state, _dispatch, view) => {
      if (!view || isImeComposing(state, view)) return false;
      const { from, to, empty } = state.selection;
      if (empty) {
        insertEmptyLink(view);
        return true;
      }
      openLinkEditorPopover(view, from, to);
      return true;
    },
    'Mod-0': (state, dispatch) => {
      const { $from } = state.selection;
      const pos = $from.before();
      if (dispatch) {
        dispatch(state.tr.setBlockType(pos, pos + $from.parent.nodeSize, editorSchema.nodes.paragraph));
      }
      return true;
    },
    'Mod-1': setHeadingLevel(1),
    'Mod-2': setHeadingLevel(2),
    'Mod-3': setHeadingLevel(3),
    'Mod-4': setHeadingLevel(4),
    'Mod-5': setHeadingLevel(5),
    'Mod-6': setHeadingLevel(6),
    'Shift-Enter': chainCommands(exitCode, (state, dispatch) => {
      if (dispatch) {
        dispatch(state.tr.replaceSelectionWith(editorSchema.nodes.hard_break.create()).scrollIntoView());
      }
      return true;
    }),
    Enter: chainCommands(splitListItem(editorSchema.nodes.task_item), splitListItem(editorSchema.nodes.list_item)),
    Tab: chainCommands(
      goToNextCell(1),
      sinkListItem(editorSchema.nodes.task_item),
      sinkListItem(editorSchema.nodes.list_item)
    ),
    'Shift-Tab': chainCommands(
      goToNextCell(-1),
      liftListItem(editorSchema.nodes.task_item),
      liftListItem(editorSchema.nodes.list_item)
    ),
    'Mod-Enter': (state, dispatch) => addRowAfter(state, dispatch),
    'Mod-Shift-Backspace': (state, dispatch) => deleteRow(state, dispatch),
    ArrowUp: enterCodeBlockFromOutside(-1),
    ArrowDown: enterCodeBlockFromOutside(1),
    ArrowLeft: enterCodeBlockFromOutside(-1),
    ArrowRight: enterCodeBlockFromOutside(1)
  });
}

function createSubstitutionsPlugin(
  getCfg: () => {
    smartQuotes: boolean;
    smartDashes: boolean;
    textReplacements: TextReplacementRule[];
  }
): Plugin {
  return new Plugin({
    props: {
      handleTextInput(view, from, to, text) {
        if (isImeComposing(view.state, view)) return false;
        const { $from } = view.state.selection;
        if ($from.parent.type.spec.code || $from.marks().some((m) => m.type.name === 'code')) {
          return false;
        }
        const cfg = getCfg();
        const blockStart = $from.start();
        const beforeText = view.state.doc.textBetween(blockStart, from, '', '');

        if (cfg.smartQuotes && (text === '"' || text === "'")) {
          const prevChar = beforeText.slice(-1);
          const isOpen = !prevChar || /[\s([{<\u2014\u2013]/.test(prevChar);
          const replacement = text === '"' ? (isOpen ? '“' : '”') : isOpen ? '‘' : '’';
          view.dispatch(view.state.tr.insertText(replacement, from, to).scrollIntoView());
          return true;
        }

        if (cfg.smartDashes) {
          if (text === '-' && beforeText.endsWith('–')) {
            view.dispatch(view.state.tr.insertText('—', from - 1, to).scrollIntoView());
            return true;
          }
          if (text === '-' && beforeText.endsWith('-') && !beforeText.endsWith('--')) {
            view.dispatch(view.state.tr.insertText('–', from - 1, to).scrollIntoView());
            return true;
          }
          if (text === '.' && beforeText.endsWith('..')) {
            view.dispatch(view.state.tr.insertText('…', from - 2, to).scrollIntoView());
            return true;
          }
        }

        if (cfg.textReplacements.length > 0 && /\s/.test(text)) {
          for (const rule of cfg.textReplacements) {
            if (rule.from && beforeText.endsWith(rule.from)) {
              const replaceStart = from - rule.from.length;
              if (replaceStart >= blockStart) {
                view.dispatch(view.state.tr.insertText(rule.to + text, replaceStart, to).scrollIntoView());
                return true;
              }
            }
          }
        }

        return false;
      }
    }
  });
}

/**
 * Elements that open the source panel on double-click → the node DOM to look up. Only places
 * that cannot be edited with a single click (see docs/shortcuts): rules, TOC, images (title /
 * size), footnote references and labels, and the callout kind bar.
 */
const DBLCLICK_SOURCE_TARGETS: Array<{ selector: string; nodeDom: (el: Element) => Element | null }> = [
  { selector: '.pm-hr', nodeDom: (el) => el },
  { selector: '.pm-toc-box', nodeDom: (el) => el },
  { selector: '.pm-image img', nodeDom: (el) => el.closest('.pm-image') },
  { selector: '.pm-footnote-ref', nodeDom: (el) => el },
  { selector: '.pm-callout-title', nodeDom: (el) => el.closest('.pm-callout') },
  { selector: '.pm-footnote-def .pm-md-blockmeta', nodeDom: (el) => el.closest('.pm-footnote-def') }
];

/** The element under `target` that reacts to a double-click (the hovered part), or null. */
function findDblclickHit(target: Element): { hit: Element; nodeDom: Element | null } | null {
  // Never inside an embedded editor (code block, math, inputs of node views).
  if (target.closest('.cm-editor, input, textarea, .pm-block-source')) return null;
  for (const { selector, nodeDom } of DBLCLICK_SOURCE_TARGETS) {
    const hit = target.closest(selector);
    if (hit) return { hit, nodeDom: nodeDom(hit) };
  }
  return null;
}

/** The node DOM whose source a double-click on `target` should open, or null. */
export function findDblclickSourceElement(target: Element): Element | null {
  return findDblclickHit(target)?.nodeDom ?? null;
}

/** True for a document that is a single empty paragraph (a new tab, or everything deleted). */
export function isEmptyDoc(doc: EditorState['doc']): boolean {
  if (doc.childCount !== 1) return false;
  const only = doc.firstChild!;
  return only.type.name === 'paragraph' && only.content.size === 0;
}

/** Marks an empty document so CSS can show a hint where the first line goes (`pm-empty-doc`). */
function createEmptyDocHintPlugin(): Plugin {
  return new Plugin({
    view(editorView) {
      editorView.dom.style.setProperty('--pm-empty-hint', JSON.stringify(t('template.emptyDocHint')));
      const sync = (view: EditorView) => view.dom.classList.toggle('pm-empty-doc', isEmptyDoc(view.state.doc));
      sync(editorView);
      return { update: sync };
    }
  });
}

export function createMarkdownEditor(
  mount: HTMLElement,
  initialMarkdown = '',
  options?: {
    onChange?: (markdown: string) => void;
    onSelectionChange?: () => void;
    scrollContainer?: HTMLElement | null;
    enableTableToolbar?: boolean;
    getActiveFilePath?: () => string | null;
  }
): MarkdownEditorController {
  const doc = parseDocument(initialMarkdown);
  let isReadOnly = false;
  let typewriterMode = false;
  let substitutionCfg = {
    smartQuotes: false,
    smartDashes: false,
    textReplacements: [] as TextReplacementRule[]
  };
  let showBrMarkers = false;
  let imagePolicy = {
    action: 'none' as AppSettings['imageInsertAction'],
    copyFolder: 'assets'
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const plugins: Plugin<any>[] = [
    createImeGuardPlugin(),
    createMarkerRevealPlugin(openLinkEditorPopover, (v, mark) => expandMarkSourceAtSelection(v, mark)),
    createRawMarkEditPlugin(),
    createSourceSnapshotPlugin(),
    createImageAlignPlugin(),
    createSearchPlugin(),
    createSubstitutionsPlugin(() => substitutionCfg),
    createMarkdownInputRules(editorSchema),
    createTaskCheckboxPlugin(),
    createMarkerBoundaryKeymap(),
    createVisibleBrPlugin(() => showBrMarkers),
    buildEditorKeymap(),
    keymap(baseKeymap),
    history(),
    dropCursor(),
    gapCursor(),
    columnResizing(),
    tableEditing(),
    createEmptyDocHintPlugin()
  ];

  if (options?.enableTableToolbar !== false) {
    plugins.push(
      createTableToolbarPlugin((v) => {
        openBlockSourceEditor(v, blockSourceContainer(), findBlockSourceTarget(v.state));
      })
    );
  }

  const state = EditorState.create({
    schema: editorSchema,
    doc,
    plugins
  });

  const centerActiveLineInTypewriter = () => {
    if (!typewriterMode || !options?.scrollContainer) return;
    if (isImeComposing(view.state, view)) return;
    try {
      const coords = view.coordsAtPos(view.state.selection.from);
      const container = options.scrollContainer;
      const rect = container.getBoundingClientRect();
      const targetCenter = rect.top + rect.height * 0.45;
      const delta = coords.top - targetCenter;
      if (Math.abs(delta) > 16) {
        container.scrollTop += delta;
      }
    } catch {
      // Ignore unmeasured positions
    }
  };

  const view = new EditorView(mount, {
    state,
    editable: () => !isReadOnly,
    clipboardTextParser: (text) => parseMarkdown(text),
    clipboardTextSerializer: (sliceDoc) => serializeMarkdown(sliceDoc),
    nodeViews: {
      front_matter: (node, v, getPos) => new FrontMatterView(node, v, getPos),
      toc: (node, v) => new TocView(node, v),
      code_block: (node, v, getPos) => new CodeBlockView(node, v, getPos),
      image: (node, v, getPos) => new ImageView(node, v, getPos, options?.getActiveFilePath),
      inline_math: (node, v, getPos) => new InlineMathView(node, v, getPos),
      math_block: (node, v, getPos) => new MathBlockView(node, v, getPos),
      html_block: (node, v, getPos) => new HtmlBlockView(node, v, getPos),
      html_inline: (node, v, getPos) => new HtmlInlineView(node, v, getPos)
    },
    handleClick(_v, _pos, event) {
      if (event.ctrlKey || event.metaKey) {
        const link = (event.target as HTMLElement | null)?.closest('a.pm-link') as HTMLAnchorElement | null;
        const href = link?.getAttribute('href') ?? '';
        if (href.startsWith('#')) {
          event.preventDefault();
          const slug = href.slice(1).toLowerCase();
          const headings = extractHeadings(view.state.doc);
          const match = headings.find((h) => slugifyHeading(h.text) === slug);
          if (match) {
            scrollToPos(match.pos);
            return true;
          }
        }
      }
      return false;
    },
    handleDrop(v, event) {
      const files = event.dataTransfer?.files;
      if (!files || files.length === 0) return false;
      const imgFile = Array.from(files).find((f) => /\.(png|jpe?g|gif|webp|svg)$/i.test(f.name));
      if (!imgFile) return false;
      event.preventDefault();
      const filePath = window.editorAPI?.getPathForFile?.(imgFile) ?? '';
      const dropPos = v.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? v.state.selection.from;
      v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(dropPos))));
      if (filePath) {
        void insertImageFromSource({ src: filePath, alt: imgFile.name });
        return true;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string' && !v.isDestroyed) {
          void insertImageFromSource({ dataUrl: reader.result, alt: imgFile.name });
        }
      };
      reader.readAsDataURL(imgFile);
      return true;
    },
    handlePaste(v, event) {
      const items = event.clipboardData?.items;
      if (!items) return false;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (!blob) continue;
          event.preventDefault();
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string' && !v.isDestroyed) {
              void insertImageFromSource({ dataUrl: reader.result, alt: t('template.pastedImageAlt') });
            }
          };
          reader.readAsDataURL(blob);
          return true;
        }
      }
      return false;
    },
    dispatchTransaction(tr) {
      const nextState = view.state.apply(tr);
      view.updateState(nextState);
      if (tr.scrolledIntoView) view.scrollSelectionIntoView();
      if (tr.docChanged && options?.onChange) {
        // With formatting open for raw editing, report the Markdown a save writes (as getMarkdown).
        options.onChange(serializeDocument(docWithRawEditCommitted(nextState), getSourceSnapshot(nextState)));
      }
      if ((tr.docChanged || tr.selectionSet) && options?.onSelectionChange) {
        options.onSelectionChange();
      }
      if (typewriterMode && (tr.docChanged || tr.selectionSet)) {
        requestAnimationFrame(centerActiveLineInTypewriter);
      }
    }
  });

  const scrollToPos = (pos: number) => {
    const clamped = Math.max(0, Math.min(pos + 1, view.state.doc.content.size));
    view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(clamped))).scrollIntoView());
    const dom = view.nodeDOM(pos);
    if (dom instanceof HTMLElement && typeof dom.scrollIntoView === 'function') {
      dom.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    view.focus();
  };

  const blockSourceContainer = (): HTMLElement => options?.scrollContainer ?? mount.parentElement ?? mount;

  // Double-click opens the Markdown source of elements a single click cannot edit. Text (where a
  // double-click selects a word) and elements with their own click-to-edit UI are left alone.
  view.dom.addEventListener('dblclick', (event) => {
    if (isReadOnly || !(event.target instanceof Element)) return;
    const nodeDom = findDblclickSourceElement(event.target);
    if (!nodeDom) return;
    let pos = -1;
    view.state.doc.descendants((_node, p) => {
      if (pos >= 0) return false;
      if (view.nodeDOM(p) === nodeDom) pos = p;
      return true;
    });
    if (pos < 0) return;
    const target = findBlockSourceTarget(view.state, pos);
    if (!target) return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    openBlockSourceEditor(view, blockSourceContainer(), target);
  });

  // Hint on hover. The tooltip is only attached while hovered so it never ends up in copied or
  // exported HTML, and an element's own title (e.g. an image title) is left alone.
  view.dom.addEventListener('mouseover', (event) => {
    if (isReadOnly || !(event.target instanceof Element)) return;
    const found = findDblclickHit(event.target);
    if (!found || found.hit.hasAttribute('title')) return;
    found.hit.setAttribute('title', t('blockSource.dblclickHint'));
    found.hit.setAttribute('data-dblclick-hint', '');
  });
  view.dom.addEventListener('mouseout', (event) => {
    const el = event.target instanceof Element ? event.target.closest('[data-dblclick-hint]') : null;
    if (!el || (event.relatedTarget instanceof Node && el.contains(event.relatedTarget))) return;
    el.removeAttribute('title');
    el.removeAttribute('data-dblclick-hint');
  });

  const getViewportAnchor = (): { pos: number; offsetPx: number } | null => {
    const container = options?.scrollContainer;
    if (!container || view.isDestroyed) return null;
    const rect = container.getBoundingClientRect();
    const domRect = view.dom.getBoundingClientRect();
    if (domRect.width === 0 || domRect.height === 0) return null;
    // Probe a few points down the left part of the text column for the first text position.
    const xs = [domRect.left + Math.min(48, domRect.width / 3), domRect.left + domRect.width / 2];
    const top = Math.max(rect.top, domRect.top);
    for (let dy = 4; dy < rect.height; dy += 12) {
      for (const x of xs) {
        const hit = view.posAtCoords({ left: x, top: top + dy });
        if (!hit) continue;
        try {
          const coords = view.coordsAtPos(hit.pos);
          return { pos: hit.pos, offsetPx: coords.top - rect.top };
        } catch {
          return { pos: hit.pos, offsetPx: dy };
        }
      }
    }
    return null;
  };

  const scrollPosToOffset = (pos: number, offsetPx: number) => {
    const container = options?.scrollContainer;
    if (!container || view.isDestroyed) return;
    const clamped = Math.max(0, Math.min(pos, view.state.doc.content.size));
    try {
      const coords = view.coordsAtPos(clamped);
      const rect = container.getBoundingClientRect();
      container.scrollTop += coords.top - rect.top - offsetPx;
    } catch {
      // Ignore unmeasured positions
    }
  };

  const setCursor = (pos: number, focus = true) => {
    if (view.isDestroyed) return;
    const clamped = Math.max(0, Math.min(pos, view.state.doc.content.size));
    const place = () => {
      const sel = TextSelection.near(view.state.doc.resolve(clamped));
      view.dispatch(view.state.tr.setSelection(sel));
      return sel.head;
    };
    if (focus) view.focus();
    const target = place();
    // Focusing fires a late `selectionchange` that can carry the DOM caret from before the
    // re-render; put the cursor back if that moved it.
    requestAnimationFrame(() => {
      if (!view.isDestroyed && view.state.selection.head !== target) place();
    });
  };

  const insertTable = (rows = 3, cols = 3) => {
    const headerCells = Array.from({ length: cols }, (_, i) =>
      editorSchema.nodes.table_header.create(
        null,
        editorSchema.nodes.paragraph.create(null, editorSchema.text(t('template.tableHeader', { n: i + 1 })))
      )
    );
    const bodyRows = Array.from({ length: Math.max(1, rows - 1) }, () =>
      editorSchema.nodes.table_row.create(
        null,
        Array.from({ length: cols }, () =>
          editorSchema.nodes.table_cell.create(null, editorSchema.nodes.paragraph.create())
        )
      )
    );
    const table = editorSchema.nodes.table.create(null, [
      editorSchema.nodes.table_row.create(null, headerCells),
      ...bodyRows
    ]);
    const tr = view.state.tr.replaceSelectionWith(table).scrollIntoView();
    const pos = Math.min(view.state.selection.from + 3, tr.doc.content.size);
    tr.setSelection(TextSelection.near(tr.doc.resolve(pos)));
    view.dispatch(tr);
    view.focus();
  };

  const insertImageFromSource = async (payload: { src?: string; dataUrl?: string; alt?: string }) => {
    let finalSrc = payload.src ?? payload.dataUrl ?? '';
    const frontCopyFolder = extractFrontMatterProperty(serializeMarkdown(view.state.doc), 'copy-images-to');
    const targetFolder = frontCopyFolder || imagePolicy.copyFolder;

    if (imagePolicy.action === 'upload' && window.editorAPI?.uploadImage) {
      const up = await window.editorAPI.uploadImage({
        src: payload.src,
        dataUrl: payload.dataUrl,
        fileName: payload.alt
      });
      if (up?.url) finalSrc = up.url;
    } else if (imagePolicy.action === 'copy' && window.editorAPI?.copyImageToFolder) {
      // Front matter may name the folder, but only the user's own setting turns copying on
      // (the main process also keeps a front matter folder inside the document's folder)
      const copied = await window.editorAPI.copyImageToFolder({
        src: payload.src,
        dataUrl: payload.dataUrl,
        fileName: payload.alt,
        targetFolder
      });
      if (copied?.src) finalSrc = copied.src;
    }

    if (!finalSrc || view.isDestroyed) return;
    const node = editorSchema.nodes.image.create({
      src: finalSrc,
      alt: payload.alt ?? t('template.imageAlt')
    });
    view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
    view.focus();
  };

  return {
    view,
    // Formatting open for raw editing (`**bold**` as text) is saved as the formatting it is.
    // Blocks not edited since the document was opened keep their original source.
    getMarkdown: () => serializeDocument(docWithRawEditCommitted(view.state), getSourceSnapshot(view.state)),
    setMarkdown: (md: string) => {
      const nextDoc = parseDocument(md);
      const nextState = EditorState.create({
        schema: editorSchema,
        doc: nextDoc,
        plugins: view.state.plugins
      });
      view.updateState(nextState);
    },
    replaceMarkdown: (md: string) => {
      const nextDoc = parseDocument(md);
      const tr = view.state.tr
        .replaceWith(0, view.state.doc.content.size, nextDoc.content)
        .setMeta(sourceSnapshotKey, { snapshot: sourceSnapshotOf(nextDoc) });
      view.dispatch(tr.scrollIntoView());
    },
    getStats: (): DocumentStats => {
      const text = view.state.doc.textBetween(0, view.state.doc.content.size, '\n', '\n');
      const trimmed = text.trim();
      const words = trimmed ? trimmed.split(/\s+/).length : 0;
      const chars = text.length;
      const charsNoSpace = text.replace(/\s+/g, '').length;
      const lines = trimmed ? text.split(/\r?\n/).length : 0;
      const totalSeconds = Math.round((words / 250) * 60);
      const minutes = Math.floor(totalSeconds / 60);
      const seconds = totalSeconds % 60;

      const { from, to, empty } = view.state.selection;
      let selectedWords = 0;
      let selectedChars = 0;
      let selectedLines = 0;
      if (!empty) {
        const selText = view.state.doc.textBetween(from, to, '\n', '\n');
        const selTrimmed = selText.trim();
        selectedWords = selTrimmed ? selTrimmed.split(/\s+/).length : 0;
        selectedChars = selText.replace(/\s+/g, '').length;
        selectedLines = selTrimmed ? selText.split(/\r?\n/).length : 0;
      }

      return {
        words,
        chars,
        charsNoSpace,
        lines,
        minutes,
        seconds,
        selectedWords,
        selectedChars,
        selectedLines
      };
    },
    getHeadings: () => extractHeadings(view.state.doc),
    scrollToPos,
    getViewportAnchor,
    scrollPosToOffset,
    setCursor,
    insertTable,
    insertImageFromSource,
    applySettings: (settings: AppSettings) => {
      substitutionCfg = {
        smartQuotes: settings.smartQuotes,
        smartDashes: settings.smartDashes,
        textReplacements: settings.textReplacements
      };
      imagePolicy = {
        action: settings.imageInsertAction,
        copyFolder: settings.imageCopyFolder
      };
      view.dom.setAttribute('spellcheck', settings.spellcheckEnabled ? 'true' : 'false');
      setDiagramsRenderEnabled(settings.enableDiagrams);
      setCodeLineNumberMode(settings.codeLineNumbers);
      setInlineHtmlRenderEnabled(settings.enableInlineHtml);
      setMathAutoNumbering(settings.autoNumberMath);
      setPreserveSingleLineBreak(settings.preserveSingleLineBreak);
      showBrMarkers = settings.visibleBr;
      mount.classList.toggle('indent-first-line', settings.indentFirstLine);
      // Refresh document DOM to reflect diagram / inline HTML / MathJax changes
      view.updateState(view.state);
    },
    setReadOnly: (readonly: boolean) => {
      isReadOnly = readonly;
      mount.classList.toggle('is-readonly-mode', readonly);
      view.setProps({ editable: () => !isReadOnly });
    },
    setFocusMode: (enabled: boolean) => {
      mount.classList.toggle('is-focus-mode', enabled);
    },
    setTypewriterMode: (enabled: boolean) => {
      typewriterMode = enabled;
      mount.classList.toggle('is-typewriter-mode', enabled);
      if (enabled) centerActiveLineInTypewriter();
    },
    applyFormatCommand: (command: string) => {
      if (isReadOnly || isImeComposing(view.state, view)) return;
      const { $from, from, to, empty } = view.state.selection;
      if (command === 'paragraph') {
        const pos = $from.before();
        view.dispatch(view.state.tr.setBlockType(pos, pos + $from.parent.nodeSize, editorSchema.nodes.paragraph));
      } else if (command === 'heading:increase') {
        const cur = $from.parent.type.name === 'heading' ? Number($from.parent.attrs.level) : 7;
        const next = Math.max(1, cur - 1);
        setHeadingLevel(next)(view.state, view.dispatch);
      } else if (command === 'heading:decrease') {
        if ($from.parent.type.name === 'heading') {
          const cur = Number($from.parent.attrs.level);
          if (cur >= 6) {
            const pos = $from.before();
            view.dispatch(view.state.tr.setBlockType(pos, pos + $from.parent.nodeSize, editorSchema.nodes.paragraph));
          } else {
            setHeadingLevel(cur + 1)(view.state, view.dispatch);
          }
        }
      } else if (command.startsWith('heading:')) {
        const level = Number(command.split(':')[1]);
        if (level >= 1 && level <= 6) {
          setHeadingLevel(level)(view.state, view.dispatch);
        }
      } else if (command === 'blockquote') {
        wrapIn(editorSchema.nodes.blockquote)(view.state, view.dispatch);
      } else if (command === 'code_block') {
        // wraps the selected text (or replaces the current empty line) with a fence, no language
        const selectedText = !empty ? view.state.doc.textBetween(from, to, '\n', '\n') : '';
        const node = editorSchema.nodes.code_block.create(
          { language: '' },
          selectedText ? editorSchema.text(selectedText) : null
        );
        if (empty && $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0) {
          const pos = $from.before();
          view.dispatch(view.state.tr.replaceWith(pos, pos + $from.parent.nodeSize, node).scrollIntoView());
        } else {
          view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
        }
      } else if (command === 'diagram:mermaid') {
        const sample = t('template.mermaid');
        const node = editorSchema.nodes.code_block.create({ language: 'mermaid' }, editorSchema.text(sample));
        view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
      } else if (command === 'diagram:sequence') {
        const sample = t('template.sequence');
        const node = editorSchema.nodes.code_block.create({ language: 'sequence' }, editorSchema.text(sample));
        view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
      } else if (command === 'diagram:flow') {
        const sample = t('template.flow');
        const node = editorSchema.nodes.code_block.create({ language: 'flow' }, editorSchema.text(sample));
        view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
      } else if (command === 'html_block') {
        const sample = `<div style="padding: 8px 12px; border-left: 3px solid #2563eb; background: #eff6ff;">\n  ${t('template.htmlBlock')}\n</div>`;
        const node = editorSchema.nodes.html_block.create({ html: sample });
        view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
      } else if (command === 'math_block') {
        const node = editorSchema.nodes.math_block.create({ latex: 'a^2 + b^2 = c^2' });
        view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
      } else if (command === 'refreshMath') {
        clearMathCache();
        resetMathNumbers();
        view.updateState(view.state);
      } else if (command === 'inline_math') {
        const selected = !empty ? view.state.doc.textBetween(from, to) : 'E = mc^2';
        const node = editorSchema.nodes.inline_math.create({ latex: selected });
        view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
      } else if (command === 'bullet_list') {
        wrapInList(editorSchema.nodes.bullet_list)(view.state, view.dispatch);
      } else if (command === 'ordered_list') {
        wrapInList(editorSchema.nodes.ordered_list)(view.state, view.dispatch);
      } else if (command === 'task_list') {
        const item = editorSchema.nodes.task_item.create({ checked: false }, editorSchema.nodes.paragraph.create());
        const list = editorSchema.nodes.task_list.create(null, item);
        view.dispatch(view.state.tr.replaceSelectionWith(list).scrollIntoView());
      } else if (command === 'table') {
        insertTable(3, 3);
      } else if (command === 'table:addRowBefore') {
        addRowBefore(view.state, view.dispatch);
      } else if (command === 'table:addRowAfter') {
        addRowAfter(view.state, view.dispatch);
      } else if (command === 'table:moveRowUp') {
        moveRowUp(view.state, view.dispatch);
      } else if (command === 'table:moveRowDown') {
        moveRowDown(view.state, view.dispatch);
      } else if (command === 'table:deleteRow') {
        deleteRow(view.state, view.dispatch);
      } else if (command === 'table:addColBefore') {
        addColumnBefore(view.state, view.dispatch);
      } else if (command === 'table:addColAfter') {
        addColumnAfter(view.state, view.dispatch);
      } else if (command === 'table:moveColLeft') {
        moveColumnLeft(view.state, view.dispatch);
      } else if (command === 'table:moveColRight') {
        moveColumnRight(view.state, view.dispatch);
      } else if (command === 'table:deleteCol') {
        deleteColumn(view.state, view.dispatch);
      } else if (command === 'table:deleteTable') {
        deleteTable(view.state, view.dispatch);
      } else if (command === 'table:togglePretty') {
        // Toggle aligned (padded) Markdown source for the table holding the caret
        for (let d = $from.depth; d > 0; d--) {
          const node = $from.node(d);
          if (node.type.name === 'table') {
            view.dispatch(
              view.state.tr.setNodeMarkup($from.before(d), undefined, { ...node.attrs, pretty: !node.attrs.pretty })
            );
            break;
          }
        }
      } else if (command === 'horizontal_rule') {
        const hr = editorSchema.nodes.horizontal_rule.create();
        const p = editorSchema.nodes.paragraph.create();
        view.dispatch(
          view.state.tr
            .replaceSelectionWith(hr)
            .insert(view.state.selection.from + 1, p)
            .scrollIntoView()
        );
      } else if (command === 'toc') {
        const toc = editorSchema.nodes.toc.create();
        view.dispatch(view.state.tr.replaceSelectionWith(toc).scrollIntoView());
      } else if (command === 'front_matter') {
        const first = view.state.doc.firstChild;
        if (first?.type.name !== 'front_matter') {
          const fm = editorSchema.nodes.front_matter.create({ yaml: `title: ${t('template.frontMatterTitle')}` });
          view.dispatch(view.state.tr.insert(0, fm).scrollIntoView());
        }
      } else if (command.startsWith('callout:')) {
        const kind = command.split(':')[1] || 'NOTE';
        const callout = editorSchema.nodes.callout.create({ kind }, editorSchema.nodes.paragraph.create());
        view.dispatch(view.state.tr.replaceSelectionWith(callout).scrollIntoView());
      } else if (command === 'link') {
        if (!empty) {
          openLinkEditorPopover(view, from, to);
        } else {
          insertEmptyLink(view);
          return;
        }
      } else if (command === 'clearFormat') {
        if (!empty) {
          let tr = view.state.tr;
          for (const markName of Object.keys(editorSchema.marks)) {
            tr = tr.removeMark(from, to, editorSchema.marks[markName]);
          }
          view.dispatch(tr);
        }
      } else if (command in editorSchema.marks) {
        toggleMark(editorSchema.marks[command])(view.state, view.dispatch);
      }
      view.focus();
    },
    getState: () => view.state,
    setState: (next: EditorState) => {
      view.updateState(next);
      options?.onSelectionChange?.();
    },
    getSelectionMarkdown: () => {
      const { from, to, empty } = view.state.selection;
      if (empty) return '';
      return serializeMarkdown(view.state.doc.cut(from, to)).trim();
    },
    getSelectionText: () => {
      const { from, to, empty } = view.state.selection;
      return empty ? '' : view.state.doc.textBetween(from, to, '\n', '\n');
    },
    insertPlainText: (text: string) => {
      if (isReadOnly || !text) return;
      const normalized = text.replace(/\r\n?/g, '\n');
      const { $from } = view.state.selection;
      if ($from.parent.type.spec.code || !normalized.includes('\n')) {
        view.dispatch(view.state.tr.insertText(normalized).scrollIntoView());
        return;
      }
      // Multi-line plain text: first line joins the current block, the rest become paragraphs
      const lines = normalized.split('\n');
      const tr = view.state.tr.insertText(lines[0]);
      const $after = tr.selection.$from;
      const insertAt = $after.depth > 0 ? $after.after(1) : tr.selection.from;
      const paragraphs = lines
        .slice(1)
        .map((line) => editorSchema.nodes.paragraph.create(null, line ? editorSchema.text(line) : null));
      tr.insert(insertAt, paragraphs);
      const endPos = insertAt + paragraphs.reduce((sum, n) => sum + n.nodeSize, 0) - 1;
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(endPos, tr.doc.content.size)), -1));
      view.dispatch(tr.scrollIntoView());
    },
    insertLink: ({ text, href, title }) => {
      if (isReadOnly || !href.trim()) return;
      const mark = editorSchema.marks.link.create({ href: href.trim(), title: title?.trim() ?? '' });
      const { from, to, empty } = view.state.selection;
      const tr = view.state.tr;
      if (empty || text) {
        const label = (text ?? '').trim() || href.trim();
        tr.insertText(label, from, to);
        tr.addMark(from, from + label.length, mark);
        tr.setSelection(TextSelection.create(tr.doc, from + label.length));
      } else {
        tr.addMark(from, to, mark);
      }
      view.dispatch(tr.scrollIntoView());
      view.focus();
    },
    runAction: (action: EditorAction, arg?: unknown): string | null => {
      const state = view.state;
      const { $from, from, to } = state.selection;
      const findAncestor = (name: string): number => {
        for (let d = $from.depth; d > 0; d--) {
          if ($from.node(d).type.name === name) return d;
        }
        return -1;
      };

      if (action === 'undo') {
        undo(view.state, view.dispatch);
      } else if (action === 'redo') {
        redo(view.state, view.dispatch);
      } else if (action === 'select' || action === 'delete') {
        const unit = String(arg ?? 'word');
        if (action === 'delete' && isReadOnly) return null;
        if (unit === 'block' && action === 'delete') {
          if ($from.depth < 1) return null;
          const start = $from.before(1);
          const end = $from.after(1);
          const tr = state.tr;
          if (state.doc.childCount <= 1) {
            tr.replaceWith(start, end, editorSchema.nodes.paragraph.create());
          } else {
            tr.delete(start, end);
          }
          tr.setSelection(Selection.near(tr.doc.resolve(Math.min(start, tr.doc.content.size))));
          view.dispatch(tr.scrollIntoView());
          view.focus();
          return null;
        }
        let range: { from: number; to: number } | null = null;
        if (unit === 'word') range = findTextUnitRange(state, 'word');
        else if (unit === 'sentence') range = findTextUnitRange(state, 'sentence');
        else if (unit === 'styled') range = findStyledScopeRange(state);
        else if (unit === 'block' && $from.parent.isTextblock) range = { from: $from.start(), to: $from.end() };
        if (!range) return null;
        if (action === 'select') {
          view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, range.from, range.to)));
        } else {
          view.dispatch(state.tr.delete(range.from, range.to).scrollIntoView());
        }
      } else if (action === 'jump') {
        const where = String(arg ?? 'selection');
        const container = options?.scrollContainer ?? null;
        if (where === 'top') {
          view.dispatch(state.tr.setSelection(Selection.atStart(state.doc)).scrollIntoView());
          if (container) container.scrollTop = 0;
        } else if (where === 'bottom') {
          view.dispatch(state.tr.setSelection(Selection.atEnd(state.doc)).scrollIntoView());
          if (container) container.scrollTop = container.scrollHeight;
        } else {
          try {
            const coords = view.coordsAtPos(from);
            if (container) {
              const rect = container.getBoundingClientRect();
              container.scrollTop += coords.top - (rect.top + rect.height / 2);
            }
          } catch {
            view.dispatch(state.tr.scrollIntoView());
          }
        }
      } else if (action === 'task') {
        if (isReadOnly) return null;
        let d = findAncestor('task_item');
        if (d === -1) {
          // A task item in a list that also has plain items
          const li = findAncestor('list_item');
          if (li !== -1 && $from.node(li).attrs.checked != null) d = li;
        }
        if (d === -1) return null;
        const item = $from.node(d);
        const mode = String(arg ?? 'toggle');
        const checked = mode === 'complete' ? true : mode === 'incomplete' ? false : !item.attrs.checked;
        view.dispatch(state.tr.setNodeMarkup($from.before(d), undefined, { ...item.attrs, checked }));
      } else if (action === 'listIndent') {
        if (isReadOnly) return null;
        const cmd =
          Number(arg ?? 1) < 0
            ? chainCommands(liftListItem(editorSchema.nodes.task_item), liftListItem(editorSchema.nodes.list_item))
            : chainCommands(sinkListItem(editorSchema.nodes.task_item), sinkListItem(editorSchema.nodes.list_item));
        cmd(view.state, view.dispatch, view);
      } else if (action === 'insertParagraph') {
        if (isReadOnly || $from.depth < 1) return null;
        const pos = arg === 'before' ? $from.before(1) : $from.after(1);
        const tr = state.tr.insert(pos, editorSchema.nodes.paragraph.create());
        tr.setSelection(TextSelection.create(tr.doc, pos + 1));
        view.dispatch(tr.scrollIntoView());
      } else if (action === 'insertFootnote') {
        if (isReadOnly) return null;
        let maxLabel = 0;
        state.doc.descendants((node) => {
          if (node.type.name === 'footnote_ref' || node.type.name === 'footnote_def') {
            const n = Number(node.attrs.label);
            if (Number.isFinite(n)) maxLabel = Math.max(maxLabel, n);
          }
          return true;
        });
        const label = String(maxLabel + 1);
        const tr = state.tr.replaceSelectionWith(editorSchema.nodes.footnote_ref.create({ label }), false);
        const endPos = tr.doc.content.size;
        tr.insert(endPos, editorSchema.nodes.footnote_def.create({ label }));
        tr.setSelection(TextSelection.create(tr.doc, endPos + 1));
        view.dispatch(tr.scrollIntoView());
      } else if (action === 'insertComment') {
        if (isReadOnly) return null;
        const inner = state.selection.empty
          ? ` ${t('template.comment')} `
          : ` ${state.doc.textBetween(from, to, ' ')} `;
        const node = editorSchema.nodes.html_inline.create({ html: `<!--${inner}-->` });
        view.dispatch(state.tr.replaceSelectionWith(node).scrollIntoView());
      } else if (action === 'copyCodeContent') {
        if ($from.parent.type.name === 'code_block') return $from.parent.textContent;
        const d = findAncestor('code_block');
        return d === -1 ? null : $from.node(d).textContent;
      } else if (action === 'copyTable') {
        const d = findAncestor('table');
        if (d === -1) return null;
        return serializeMarkdown(editorSchema.nodes.doc.create(null, $from.node(d))).trim();
      } else if (action === 'editBlockSource') {
        if (isReadOnly) return null;
        const target = findBlockSourceTarget(state, typeof arg === 'number' ? arg : undefined);
        openBlockSourceEditor(view, blockSourceContainer(), target);
        return null;
      } else if (action === 'editMarkSource') {
        if (isReadOnly) return null;
        expandMarkSourceAtSelection(view);
      }
      view.focus();
      return null;
    },
    placeCursorAtCoords: (x: number, y: number) => {
      const hit = view.posAtCoords({ left: x, top: y });
      if (!hit) return;
      const { from, to } = view.state.selection;
      if (hit.pos >= from && hit.pos <= to) return;
      try {
        view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(hit.pos))));
      } catch {
        // Positions inside atom node views cannot hold a text caret; keep the selection
      }
    },
    getContextInfo: (target?: Element | null): EditorContextInfo => {
      const state = view.state;
      const { $from, empty } = state.selection;
      type Hit = { node: { type: { name: string }; attrs: Record<string, unknown> }; pos: number };
      const findNodeForDom = (dom: Element | null): Hit | null => {
        if (!dom) return null;
        let found: Hit | null = null;
        state.doc.descendants((node, pos) => {
          if (found) return false;
          if (view.nodeDOM(pos) === dom) {
            found = { node, pos };
            return false;
          }
          return true;
        });
        return found;
      };

      // Node views (code / math / html / image / toc) own their DOM, so map the clicked element back
      const blockHit = findNodeForDom(
        target?.closest('.pm-fences, .pm-math-block, .pm-html-block, .pm-toc-box') ?? null
      );
      const imageHit = findNodeForDom(target?.closest('.pm-image') ?? null);

      const ancestors: { name: string; pos: number }[] = [];
      for (let d = $from.depth; d > 0; d--) ancestors.push({ name: $from.node(d).type.name, pos: $from.before(d) });
      const has = (name: string) => ancestors.some((a) => a.name === name);
      const listAncestor = ancestors.find(
        (a) => a.name === 'bullet_list' || a.name === 'ordered_list' || a.name === 'task_list'
      );

      let outerBlock: EditorContextInfo['outerBlock'] = null;
      if (blockHit && DELETABLE_BLOCK_LABELS[blockHit.node.type.name]) {
        const name = blockHit.node.type.name;
        outerBlock = { name, label: t(DELETABLE_BLOCK_LABELS[name]), pos: blockHit.pos };
      } else {
        const a = ancestors.find((x) => DELETABLE_BLOCK_LABELS[x.name]);
        if (a) outerBlock = { name: a.name, label: t(DELETABLE_BLOCK_LABELS[a.name]), pos: a.pos };
      }

      const markSet = empty
        ? (state.storedMarks ?? $from.marks())
        : state.doc.resolve(Math.min(state.selection.from + 1, state.selection.to)).marks();
      const linkMark = $from.marks().find((m) => m.type.name === 'link');
      const blockName = blockHit?.node.type.name ?? $from.parent.type.name;

      return {
        readOnly: isReadOnly,
        hasSelection: !empty,
        marks: markSet.map((m) => m.type.name),
        blockType: blockName,
        headingLevel: !blockHit && $from.parent.type.name === 'heading' ? Number($from.parent.attrs.level) : 0,
        inTable: has('table'),
        tablePretty: (() => {
          const t = ancestors.find((x) => x.name === 'table');
          return t ? Boolean(state.doc.resolve(t.pos).nodeAfter?.attrs.pretty) : false;
        })(),
        inCodeBlock: blockName === 'code_block' || has('code_block'),
        inMath: blockName === 'math_block' || Boolean(target?.closest('.pm-inline-math')),
        inList: Boolean(listAncestor),
        listType: (listAncestor?.name as EditorContextInfo['listType']) ?? null,
        inQuote: has('blockquote') || has('callout'),
        outerBlock,
        image: imageHit
          ? {
              pos: imageHit.pos,
              src: String(imageHit.node.attrs.src ?? ''),
              zoom: (imageHit.node.attrs.zoom as string | null) ?? null,
              useHtml: Boolean(imageHit.node.attrs.useHtml),
              align: (imageHit.node.attrs.align as string | null) ?? null
            }
          : null,
        linkHref: linkMark ? String(linkMark.attrs.href ?? '') : null
      };
    },
    deleteBlockAt: (pos: number) => {
      if (isReadOnly) return;
      const node = view.state.doc.resolve(pos).nodeAfter;
      if (!node) return;
      const tr = view.state.tr;
      if (view.state.doc.childCount <= 1 && pos === 0) {
        tr.replaceWith(pos, pos + node.nodeSize, editorSchema.nodes.paragraph.create());
      } else {
        tr.delete(pos, pos + node.nodeSize);
      }
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size))));
      view.dispatch(tr.scrollIntoView());
      view.focus();
    },
    setImageAttrs: (pos: number, attrs: Record<string, unknown>) => {
      if (isReadOnly) return;
      const node = view.state.doc.resolve(pos).nodeAfter;
      if (!node || node.type.name !== 'image') return;
      view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
    },
    deleteImageAt: (pos: number) => {
      if (isReadOnly) return;
      const node = view.state.doc.resolve(pos).nodeAfter;
      if (!node || node.type.name !== 'image') return;
      view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize).scrollIntoView());
      view.focus();
    },
    destroy: () => {
      view.destroy();
    }
  };
}
