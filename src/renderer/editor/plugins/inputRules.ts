/**
 * @fileoverview Live Markdown InputRules (headings, blockquotes, lists,
 * task lists, fenced code, math blocks, GFM tables, callouts, footnotes, emoji, and inline marks).
 * All rules automatically defer while Korean/CJK IME composition is active.
 */

import {
  EditorState,
  EditorView,
  type DocNode,
  InputRule,
  inputRules,
  Mark,
  MarkType,
  NodeType,
  Plugin,
  Schema,
  TextSelection,
  Transaction,
  textblockTypeInputRule,
  wrappingInputRule
} from '../../../core/editor';
import { isImeComposing } from './imeGuardPlugin';

/** Whether the character at `pos` is inline code, where Markdown markers are literal text. */
function isInlineCodeAt(state: EditorState, pos: number): boolean {
  const code = state.schema.marks.code;
  let found = false;
  state.doc.nodesBetween(pos, pos + 1, (node) => {
    if (node.isText && code.isInSet(node.marks)) found = true;
  });
  return found;
}

/** Whether the opening or the closing marker of the typed range `[from, to)` is inside inline code. */
function typedInInlineCode(state: EditorState, from: number, to: number): boolean {
  return isInlineCodeAt(state, from) || isInlineCodeAt(state, to - 1);
}

/**
 * Turns `open + text + close` at `[from, to)` into `text` carrying `mark`. Only the markers are
 * removed, so the text keeps the formatting (bold, link…) it already has.
 */
function markTypedRange(
  state: EditorState,
  from: number,
  to: number,
  openLen: number,
  textLen: number,
  mark: Mark
): Transaction | null {
  if (typedInInlineCode(state, from, to)) return null;
  const tr = state.tr;
  tr.delete(from + openLen + textLen, to);
  tr.delete(from, from + openLen);
  tr.addMark(from, from + textLen, mark);
  tr.removeStoredMark(mark.type);
  return tr;
}

function markInputRule(
  regexp: RegExp,
  markType: MarkType,
  hasPrefixChar = false,
  getAttrs?: (match: RegExpMatchArray) => Record<string, unknown> | null
): InputRule {
  return new InputRule(regexp, (state, match, start, end) => {
    if (isImeComposing(state)) return null;
    const text = match[1];
    if (!text) return null;
    const prefixLen = hasPrefixChar && match[0].length > text.length + 2 ? 1 : 0;
    const attrs = getAttrs ? getAttrs(match) : undefined;
    const from = start + prefixLen;
    const markerLen = (end - from - text.length) / 2;
    return markTypedRange(state, from, end, markerLen, text.length, markType.create(attrs));
  });
}

function headingRule(nodeType: NodeType, maxLevel: number): InputRule {
  return textblockTypeInputRule(new RegExp(`^(#{1,${maxLevel}})\\s$`), nodeType, (match) => ({
    level: match[1].length
  }));
}

function blockquoteRule(nodeType: NodeType): InputRule {
  return wrappingInputRule(/^\s*>\s$/, nodeType);
}

function bulletListRule(nodeType: NodeType): InputRule {
  return wrappingInputRule(/^\s*([-+*])\s$/, nodeType);
}

function orderedListRule(nodeType: NodeType): InputRule {
  return wrappingInputRule(
    /^(\d+)\.\s$/,
    nodeType,
    (match) => ({ order: Number(match[1]) }),
    (match, node) => node.childCount + Number(node.attrs.order) === Number(match[1])
  );
}

function taskListRule(schema: Schema): InputRule {
  return new InputRule(/^\s*-\s\[([ xX])\]\s$/, (state, match, start, end) => {
    if (isImeComposing(state)) return null;
    const checked = match[1].toLowerCase() === 'x';
    const $start = state.doc.resolve(start);
    if ($start.parent.type.name !== 'paragraph') return null;

    const blockStart = $start.before();
    const blockEnd = $start.after();
    const remaining = $start.parent.cut($start.parentOffset);
    const taskItem = schema.nodes.task_item.create({ checked }, schema.nodes.paragraph.create(null, remaining.content));
    const taskList = schema.nodes.task_list.create(null, taskItem);
    const tr = state.tr.delete(start, end).replaceWith(blockStart, blockEnd - (end - start), taskList);
    tr.setSelection(TextSelection.near(tr.doc.resolve(blockStart + 2)));
    return tr;
  });
}

/** `[ ] ` / `[x] ` typed at the start of a bullet item gives that item a checkbox. */
function listItemTaskRule(): InputRule {
  return new InputRule(/^\[([ xX])\]\s$/, (state, match, start, end) => {
    if (isImeComposing(state)) return null;
    const $start = state.doc.resolve(start);
    const d = $start.depth;
    if ($start.parent.type.name !== 'paragraph' || d < 3) return null;
    // (This ResolvedPos takes absolute depths only)
    const item = $start.node(d - 1);
    const list = $start.node(d - 2);
    if (item.type.name !== 'list_item' || list.type.name !== 'bullet_list') return null;
    if ($start.index(d - 1) !== 0 || item.attrs.checked != null) return null;
    const checked = match[1].toLowerCase() === 'x';
    return state.tr.delete(start, end).setNodeMarkup($start.before(d - 1), undefined, { ...item.attrs, checked });
  });
}

function codeBlockRule(nodeType: NodeType): InputRule {
  return textblockTypeInputRule(/^```([a-zA-Z0-9_+-]*)\s$/, nodeType, (match) => ({
    language: match[1] || ''
  }));
}

function horizontalRuleInputRule(nodeType: NodeType): InputRule {
  return new InputRule(/^(?:---|___|\*\*\*)\s$/, (state, _match, start, _end) => {
    if (isImeComposing(state)) return null;
    const $start = state.doc.resolve(start);
    if ($start.parent.type.name !== 'paragraph') return null;
    const blockStart = $start.before();
    const blockEnd = $start.after();
    const hr = nodeType.create();
    const p = state.schema.nodes.paragraph.create();
    const tr = state.tr.replaceWith(blockStart, blockEnd, [hr, p]);
    tr.setSelection(TextSelection.near(tr.doc.resolve(blockStart + hr.nodeSize + 1)));
    return tr;
  });
}

function mathBlockRule(nodeType: NodeType): InputRule {
  return new InputRule(/^\$\$\s$/, (state, _match, start, _end) => {
    if (isImeComposing(state)) return null;
    const $start = state.doc.resolve(start);
    if ($start.parent.type.name !== 'paragraph') return null;
    const blockStart = $start.before();
    const blockEnd = $start.after();
    const mathNode = nodeType.create({ latex: '' });
    const p = state.schema.nodes.paragraph.create();
    const tr = state.tr.replaceWith(blockStart, blockEnd, [mathNode, p]);
    return tr;
  });
}

function inlineMathRule(nodeType: NodeType): InputRule {
  // No space right after the opening `$` or right before the closing one: `price $5 and $` is text.
  return new InputRule(/(?:^|[^\\])\$(?!\s)([^$\n]+?)(?<!\s)\$$/, (state, match, start, end) => {
    if (isImeComposing(state)) return null;
    const full = match[0];
    const latex = match[1].trim();
    if (!latex) return null;
    const prefixLen = full.startsWith('$') ? 0 : 1;
    if (typedInInlineCode(state, start + prefixLen, end)) return null;
    const tr = state.tr.replaceWith(start + prefixLen, end, nodeType.create({ latex }));
    return tr;
  });
}

function imageInputRule(nodeType: NodeType): InputRule {
  return new InputRule(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/, (state, match, start, end) => {
    if (isImeComposing(state)) return null;
    const [, alt, src, title] = match;
    if (typedInInlineCode(state, start, end)) return null;
    return state.tr.replaceWith(start, end, nodeType.create({ alt, src, title: title ?? '' }));
  });
}

function linkInputRule(markType: MarkType): InputRule {
  return new InputRule(/(?:^|[^!])\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/, (state, match, start, end) => {
    if (isImeComposing(state)) return null;
    const full = match[0];
    const [, text, href, title] = match;
    const prefixLen = full.startsWith('[') ? 0 : 1;
    const mark = markType.create({ href, title: title ?? '' });
    return markTypedRange(state, start + prefixLen, end, 1, text.length, mark);
  });
}

const EMOJI_MAP: Record<string, string> = {
  smile: '😄',
  grin: '😁',
  joy: '😂',
  wink: '😉',
  heart: '❤️',
  thumbsup: '👍',
  '+1': '👍',
  thumbsdown: '👎',
  check: '✅',
  white_check_mark: '✅',
  x: '❌',
  warning: '⚠️',
  fire: '🔥',
  star: '⭐',
  sparkles: '✨',
  rocket: '🚀',
  bulb: '💡',
  memo: '📝',
  book: '📖',
  bug: '🐛',
  tada: '🎉',
  thinking: '🤔',
  clap: '👏'
};

function emojiInputRule(): InputRule {
  return new InputRule(/:([a-z0-9_+-]+):$/i, (state, match, start, end) => {
    if (isImeComposing(state)) return null;
    const emoji = EMOJI_MAP[match[1].toLowerCase()];
    if (!emoji || typedInInlineCode(state, start, end)) return null;
    return state.tr.insertText(emoji, start, end);
  });
}

function tocInputRule(nodeType: NodeType): InputRule {
  return new InputRule(/^\[toc\]\s$/i, (state, _match, start) => {
    if (isImeComposing(state)) return null;
    const $start = state.doc.resolve(start);
    if ($start.parent.type.name !== 'paragraph') return null;
    const blockStart = $start.before();
    const blockEnd = $start.after();
    const toc = nodeType.create();
    const p = state.schema.nodes.paragraph.create();
    const tr = state.tr.replaceWith(blockStart, blockEnd, [toc, p]);
    tr.setSelection(TextSelection.near(tr.doc.resolve(blockStart + toc.nodeSize + 1)));
    return tr;
  });
}

/**
 * Typing `> ` already makes a blockquote, so `> [!NOTE] ` typed key by key never reaches
 * {@link calloutInputRule}. `[!KIND] ` (or `[!KIND|label] `) at the start of a blockquote's first
 * line turns that blockquote into the callout, as the parser would read it after saving.
 */
function calloutInQuoteRule(schema: Schema): InputRule {
  return new InputRule(
    /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|SUMMARY|MEMO|CHECK|QUESTION)(?:\|([^\]\n]*))?\]\s$/i,
    (state, match, start, end) => {
      if (isImeComposing(state)) return null;
      const $start = state.doc.resolve(start);
      const depth = $start.depth;
      if ($start.parent.type.name !== 'paragraph' || depth < 2) return null;
      if ($start.node(depth - 1).type !== schema.nodes.blockquote || $start.index(depth - 1) !== 0) return null;
      const quotePos = $start.before(depth - 1);
      const attrs = { kind: match[1].toUpperCase(), label: (match[2] ?? '').trim(), title: '' };
      return state.tr.delete(start, end).setNodeMarkup(quotePos, schema.nodes.callout, attrs);
    }
  );
}

function calloutInputRule(schema: Schema): InputRule {
  return new InputRule(
    /^>\s\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|SUMMARY|MEMO|CHECK|QUESTION)\]\s$/i,
    (state, match, start) => {
      if (isImeComposing(state)) return null;
      const $start = state.doc.resolve(start);
      if ($start.parent.type.name !== 'paragraph') return null;
      const kind = match[1].toUpperCase();
      const blockStart = $start.before();
      const blockEnd = $start.after();
      const callout = schema.nodes.callout.create({ kind }, schema.nodes.paragraph.create());
      const tr = state.tr.replaceWith(blockStart, blockEnd, callout);
      tr.setSelection(TextSelection.near(tr.doc.resolve(blockStart + 2)));
      return tr;
    }
  );
}

function footnoteDefInputRule(nodeType: NodeType): InputRule {
  return new InputRule(/^\[\^([^\]\s]+)\]:\s$/, (state, match, start) => {
    if (isImeComposing(state)) return null;
    const $start = state.doc.resolve(start);
    if ($start.parent.type.name !== 'paragraph') return null;
    const label = match[1];
    const blockStart = $start.before();
    const blockEnd = $start.after();
    const node = nodeType.create({ label });
    const tr = state.tr.replaceWith(blockStart, blockEnd, node);
    tr.setSelection(TextSelection.near(tr.doc.resolve(blockStart + 1)));
    return tr;
  });
}

function footnoteRefInputRule(nodeType: NodeType): InputRule {
  return new InputRule(/\[\^([^\]\s]+)\]\s$/, (state, match, start, end) => {
    if (isImeComposing(state)) return null;
    const label = match[1];
    if (typedInInlineCode(state, start, end)) return null;
    const refNode = nodeType.create({ label });
    const space = state.schema.text(' ');
    return state.tr.replaceWith(start, end, [refNode, space]);
  });
}

function gfmTableRule(schema: Schema): InputRule {
  return new InputRule(/^\|(.+\|.+)\|\s$/, (state, match, start) => {
    if (isImeComposing(state)) return null;
    const $start = state.doc.resolve(start);
    if ($start.parent.type.name !== 'paragraph') return null;
    const headers = match[1].split('|').map((s) => s.trim());
    if (headers.length < 2) return null;

    const headerCells = headers.map((h) =>
      schema.nodes.table_header.create(null, schema.nodes.paragraph.create(null, h ? schema.text(h) : undefined))
    );
    const bodyCells = headers.map(() => schema.nodes.table_cell.create(null, schema.nodes.paragraph.create()));
    const table = schema.nodes.table.create(null, [
      schema.nodes.table_row.create(null, headerCells),
      schema.nodes.table_row.create(null, bodyCells)
    ]);

    const blockStart = $start.before();
    const blockEnd = $start.after();
    const tr = state.tr.replaceWith(blockStart, blockEnd, table);
    // Focus first body cell
    const firstBodyPos = blockStart + table.firstChild!.nodeSize + 4;
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(firstBodyPos, tr.doc.content.size))));
    return tr;
  });
}

export function createMarkdownInputRules(schema: Schema): Plugin {
  const rules: InputRule[] = [
    headingRule(schema.nodes.heading, 6),
    blockquoteRule(schema.nodes.blockquote),
    taskListRule(schema),
    listItemTaskRule(),
    bulletListRule(schema.nodes.bullet_list),
    orderedListRule(schema.nodes.ordered_list),
    codeBlockRule(schema.nodes.code_block),
    horizontalRuleInputRule(schema.nodes.horizontal_rule),
    mathBlockRule(schema.nodes.math_block),
    tocInputRule(schema.nodes.toc),
    calloutInputRule(schema),
    calloutInQuoteRule(schema),
    footnoteDefInputRule(schema.nodes.footnote_def),
    gfmTableRule(schema),

    // Inline rules
    markInputRule(/\*\*([^*\n]+)\*\*$/, schema.marks.strong),
    markInputRule(/__([^_\n]+)__$/, schema.marks.strong),
    markInputRule(/(?:^|[^*])\*([^*\n]+)\*$/, schema.marks.em, true),
    // `_` opens emphasis only at a word start: `my_var_` and `파일명_버전_` stay text.
    markInputRule(/(?:^|[^_\p{L}\p{N}])_(?!\s)([^_\n]+)(?<!\s)_$/u, schema.marks.em, true),
    markInputRule(/~~([^~\n]+)~~$/, schema.marks.strike),
    markInputRule(/==([^=\n]+)==$/, schema.marks.highlight),
    // Subscript has no spaces and does not start after a digit: `3~5일, 7~` and `10~20~` are
    // ranges, `H~2~O` is a subscript.
    markInputRule(/(?:^|[^~\d])~([^~\s]+)~$/, schema.marks.sub, true),
    markInputRule(/\^([^^\n]+)\^$/, schema.marks.sup),
    markInputRule(/`([^`\n]+)`$/, schema.marks.code),
    new InputRule(/<u>([^<\n]+)<\/u>$/i, (state, match, start, end) => {
      if (isImeComposing(state)) return null;
      const text = match[1];
      if (!text) return null;
      return markTypedRange(state, start, end, 3, text.length, schema.marks.underline.create());
    }),
    footnoteRefInputRule(schema.nodes.footnote_ref),
    emojiInputRule(),
    imageInputRule(schema.nodes.image),
    linkInputRule(schema.marks.link),
    inlineMathRule(schema.nodes.inline_math)
  ];

  // Wrap inputRules with IME check via filterTransaction / handleTextInput guard
  const basePlugin = inputRules({ rules });
  const origHandleTextInput = basePlugin.props.handleTextInput;
  basePlugin.props.handleTextInput = function (view, from, to, text, deflt) {
    if (isImeComposing(view.state, view)) return false;
    return origHandleTextInput ? origHandleTextInput.call(this, view, from, to, text, deflt) : false;
  };
  return basePlugin;
}

const isTaskNode = (node: DocNode) =>
  node.type.name === 'task_item' || (node.type.name === 'list_item' && node.attrs.checked != null);

/** Toggles the task item whose checkbox is `box`. */
function toggleTaskAt(view: EditorView, box: HTMLElement): boolean {
  const $pos = view.state.doc.resolve(view.posAtDOM(box, 0));
  for (let d = $pos.depth; d >= 1; d--) {
    const node = $pos.node(d);
    if (!isTaskNode(node)) continue;
    view.dispatch(
      view.state.tr.setNodeMarkup($pos.before(d), undefined, { ...node.attrs, checked: !node.attrs.checked })
    );
    return true;
  }
  return false;
}

export function createTaskCheckboxPlugin(): Plugin {
  // A mouse click is handled on mousedown: moving the caret into the item re-renders it before
  // mouseup, and Chromium then fires no `click` (mousedown and mouseup hit different elements)
  let toggledOnMouseDown = false;
  return new Plugin({
    view(editorView) {
      const onMouseDown = (e: MouseEvent) => {
        const box = e.target as HTMLElement | null;
        if (e.button !== 0 || !box?.classList?.contains('pm-task-checkbox')) return;
        e.preventDefault();
        if (!editorView.editable) return;
        toggledOnMouseDown = toggleTaskAt(editorView, box);
      };
      editorView.dom.addEventListener('mousedown', onMouseDown, true);
      return { destroy: () => editorView.dom.removeEventListener('mousedown', onMouseDown, true) };
    },
    props: {
      handleClickOn(view, _pos, node, _nodePos, event) {
        const target = event.target as HTMLElement | null;
        if (!target?.classList.contains('pm-task-checkbox') || !isTaskNode(node)) return false;
        event.preventDefault();
        if (toggledOnMouseDown) {
          toggledOnMouseDown = false;
          return true;
        }
        // A click without a mousedown first (keyboard, assistive technology)
        if (view.editable) toggleTaskAt(view, target);
        return true;
      }
    }
  });
}

export function isSelectionInCodeOrMath(state: EditorState): boolean {
  const { $from } = state.selection;
  return $from.parent.type.name === 'code_block' || $from.parent.type.name === 'math_block';
}
