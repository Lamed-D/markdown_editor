/**
 * @fileoverview In-document Find & Replace plugin supporting case-sensitive, whole-word,
 * and regular-expression matching with inline highlight decorations.
 */

import {
  Decoration,
  DecorationSet,
  DocNode,
  EditorState,
  EditorView,
  Plugin,
  PluginKey,
  TextSelection
} from '../../../core/editor';

export interface SearchOptions {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export interface SearchMatch {
  from: number;
  to: number;
}

export interface SearchPluginState extends SearchOptions {
  matches: SearchMatch[];
  activeIndex: number;
}

export const searchPluginKey = new PluginKey<SearchPluginState>('search');
const SEARCH_META = 'search:update';

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildPattern(opts: SearchOptions): RegExp | null {
  if (!opts.query) return null;
  try {
    let src = opts.regex ? opts.query : escapeRegExp(opts.query);
    if (opts.wholeWord) {
      src = `\\b(?:${src})\\b`;
    }
    const flags = opts.caseSensitive ? 'g' : 'gi';
    return new RegExp(src, flags);
  } catch {
    return null;
  }
}

/** Stands in for an inline node without text, so string offsets equal document positions. */
const INLINE_NODE_PLACEHOLDER = '\ufffc';

/**
 * Text of a textblock in which every inline node that is not text (image, inline math, hard
 * break, footnote reference...) takes as many characters as it takes positions. `textContent`
 * gives those nodes no characters at all, which shifted every match that came after one.
 */
function searchableText(block: DocNode): string {
  let text = '';
  block.forEach((child) => {
    text += child.isText ? (child.text ?? '') : INLINE_NODE_PLACEHOLDER.repeat(child.nodeSize);
  });
  return text;
}

export function findMatchesInDoc(doc: DocNode, opts: SearchOptions): SearchMatch[] {
  const re = buildPattern(opts);
  if (!re) return [];

  const matches: SearchMatch[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const text = searchableText(node);
    if (!text) return false;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      // A match may not run through an inline node (replacing it would delete the node)
      if (m[0].includes(INLINE_NODE_PLACEHOLDER)) {
        re.lastIndex = m.index + 1;
        continue;
      }
      matches.push({
        from: pos + 1 + m.index,
        to: pos + 1 + m.index + m[0].length
      });
    }
    return false;
  });
  return matches;
}

export function createSearchPlugin(): Plugin<SearchPluginState> {
  return new Plugin<SearchPluginState>({
    key: searchPluginKey,
    state: {
      init(): SearchPluginState {
        return {
          query: '',
          caseSensitive: false,
          wholeWord: false,
          regex: false,
          matches: [],
          activeIndex: -1
        };
      },
      apply(tr, prev, _oldState, newState): SearchPluginState {
        const meta = tr.getMeta(SEARCH_META) as Partial<SearchPluginState> | undefined;
        if (!meta && !tr.docChanged) return prev;

        const nextOpts: SearchOptions = {
          query: meta?.query ?? prev.query,
          caseSensitive: meta?.caseSensitive ?? prev.caseSensitive,
          wholeWord: meta?.wholeWord ?? prev.wholeWord,
          regex: meta?.regex ?? prev.regex
        };
        const matches = findMatchesInDoc(newState.doc, nextOpts);
        let activeIndex = meta?.activeIndex ?? prev.activeIndex;
        if (matches.length === 0) {
          activeIndex = -1;
        } else if (activeIndex < 0 || activeIndex >= matches.length) {
          activeIndex = 0;
        }
        return { ...nextOpts, matches, activeIndex };
      }
    },
    props: {
      decorations(state) {
        const st = searchPluginKey.getState(state);
        if (!st || st.matches.length === 0) return DecorationSet.empty;
        const decos = st.matches.map((m, idx) =>
          Decoration.inline(m.from, m.to, {
            class: idx === st.activeIndex ? 'pm-search-match pm-search-match-active' : 'pm-search-match'
          })
        );
        return DecorationSet.create(state.doc, decos);
      }
    }
  });
}

function selectMatch(view: EditorView, match: SearchMatch): void {
  const tr = view.state.tr
    .setSelection(TextSelection.create(view.state.doc, match.from, match.to))
    .scrollIntoView();
  view.dispatch(tr);
}

export function updateSearchQuery(view: EditorView, opts: Partial<SearchOptions>, jumpToFirst = true): void {
  const prev = searchPluginKey.getState(view.state);
  const merged: SearchOptions = {
    query: opts.query ?? prev?.query ?? '',
    caseSensitive: opts.caseSensitive ?? prev?.caseSensitive ?? false,
    wholeWord: opts.wholeWord ?? prev?.wholeWord ?? false,
    regex: opts.regex ?? prev?.regex ?? false
  };
  const matches = findMatchesInDoc(view.state.doc, merged);
  const activeIndex = matches.length > 0 ? 0 : -1;
  view.dispatch(
    view.state.tr
      .setMeta(SEARCH_META, { ...merged, activeIndex })
      .setMeta('addToHistory', false)
  );
  if (jumpToFirst && matches.length > 0) {
    selectMatch(view, matches[0]);
  }
}

export function stepSearchMatch(view: EditorView, dir: 1 | -1): void {
  const st = searchPluginKey.getState(view.state);
  if (!st || st.matches.length === 0) return;
  const total = st.matches.length;
  const nextIndex = ((st.activeIndex < 0 ? 0 : st.activeIndex) + dir + total) % total;
  view.dispatch(
    view.state.tr
      .setMeta(SEARCH_META, { activeIndex: nextIndex })
      .setMeta('addToHistory', false)
  );
  selectMatch(view, st.matches[nextIndex]);
}

export function replaceCurrentMatch(view: EditorView, replacement: string): boolean {
  const st = searchPluginKey.getState(view.state);
  if (!st || st.matches.length === 0) return false;
  const idx = st.activeIndex >= 0 ? st.activeIndex : 0;
  const m = st.matches[idx];
  if (!m) return false;

  const tr = view.state.tr.insertText(replacement, m.from, m.to).scrollIntoView();
  view.dispatch(tr);

  const nextSt = searchPluginKey.getState(view.state);
  if (nextSt && nextSt.matches.length > 0) {
    const nextIdx = Math.min(idx, nextSt.matches.length - 1);
    view.dispatch(
      view.state.tr
        .setMeta(SEARCH_META, { activeIndex: nextIdx })
        .setMeta('addToHistory', false)
    );
    selectMatch(view, nextSt.matches[nextIdx]);
  }
  return true;
}

export function replaceAllMatches(view: EditorView, replacement: string): number {
  const st = searchPluginKey.getState(view.state);
  if (!st || st.matches.length === 0) return 0;
  const count = st.matches.length;
  const tr = view.state.tr;
  for (let i = st.matches.length - 1; i >= 0; i--) {
    const m = st.matches[i];
    tr.insertText(replacement, m.from, m.to);
  }
  view.dispatch(tr.scrollIntoView());
  return count;
}

export function clearSearch(view: EditorView): void {
  view.dispatch(
    view.state.tr
      .setMeta(SEARCH_META, { query: '', activeIndex: -1 })
      .setMeta('addToHistory', false)
  );
}

export function getSearchSummary(state: EditorState): { total: number; current: number } {
  const st = searchPluginKey.getState(state);
  if (!st || st.matches.length === 0) return { total: 0, current: 0 };
  return {
    total: st.matches.length,
    current: st.activeIndex >= 0 ? st.activeIndex + 1 : 1
  };
}
