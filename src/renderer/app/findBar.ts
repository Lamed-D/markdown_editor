/**
 * @fileoverview Find / replace bar of the rendered editor.
 */
import {
  clearSearch,
  getSearchSummary,
  replaceAllMatches,
  replaceCurrentMatch,
  searchPluginKey,
  stepSearchMatch,
  updateSearchQuery
} from '../editor/plugins/searchPlugin';
import type { AppContext, FindBarApi } from './context';

export function createFindBar(ctx: AppContext): FindBarApi {
  const { searchPanelEl, searchInputEl, replaceRowEl, replaceInputEl, searchCountEl } = ctx.els;
  let findCase = false;
  let findWord = false;
  let findRegex = false;

  const updateSearchCountBadge = () => {
    if (!searchCountEl) return;
    const { current, total } = getSearchSummary(ctx.editor.view.state);
    searchCountEl.textContent = `${current} / ${total}`;
  };

  const openFindPanel = (withReplace: boolean) => {
    if (ctx.isSourceMode) ctx.source.toggleSourceMode();
    if (searchPanelEl) searchPanelEl.hidden = false;
    if (replaceRowEl) replaceRowEl.hidden = !withReplace;
    searchInputEl?.focus();
    searchInputEl?.select();
    // Closing cleared the search but the field keeps its text: search for it again so the count,
    // the highlights and Enter work at once.
    if (searchInputEl?.value) triggerFindUpdate();
  };

  const closeFindPanel = () => {
    if (searchPanelEl) searchPanelEl.hidden = true;
    clearSearch(ctx.editor.view);
    updateSearchCountBadge();
    ctx.editor.view.focus();
  };

  // Find / Replace bar events
  const triggerFindUpdate = () => {
    updateSearchQuery(ctx.editor.view, {
      query: searchInputEl?.value ?? '',
      caseSensitive: findCase,
      wholeWord: findWord,
      regex: findRegex
    });
    updateSearchCountBadge();
  };

  /** Next/previous match; when the editor holds no search for the field's text (it was cleared, or
   *  the tab changed) search for it first, landing on the first match. */
  const stepFind = (dir: 1 | -1) => {
    const query = searchInputEl?.value ?? '';
    if (query && searchPluginKey.getState(ctx.editor.view.state)?.query !== query) {
      triggerFindUpdate();
      return;
    }
    stepSearchMatch(ctx.editor.view, dir);
    updateSearchCountBadge();
  };

  const install = () => {
    searchInputEl?.addEventListener('input', triggerFindUpdate);
    searchInputEl?.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        stepFind(e.shiftKey ? -1 : 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeFindPanel();
      }
    });
    replaceInputEl?.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeFindPanel();
      }
    });
    document.getElementById('search-case-btn')?.addEventListener('click', (e) => {
      findCase = !findCase;
      (e.currentTarget as HTMLElement).classList.toggle('is-active', findCase);
      triggerFindUpdate();
    });
    document.getElementById('search-word-btn')?.addEventListener('click', (e) => {
      findWord = !findWord;
      (e.currentTarget as HTMLElement).classList.toggle('is-active', findWord);
      triggerFindUpdate();
    });
    document.getElementById('search-regex-btn')?.addEventListener('click', (e) => {
      findRegex = !findRegex;
      (e.currentTarget as HTMLElement).classList.toggle('is-active', findRegex);
      triggerFindUpdate();
    });
    document.getElementById('search-prev-btn')?.addEventListener('click', () => stepFind(-1));
    document.getElementById('search-next-btn')?.addEventListener('click', () => stepFind(1));
    document.getElementById('search-toggle-replace-btn')?.addEventListener('click', () => {
      if (replaceRowEl) replaceRowEl.hidden = !replaceRowEl.hidden;
    });
    document.getElementById('search-close-btn')?.addEventListener('click', closeFindPanel);
    document.getElementById('replace-one-btn')?.addEventListener('click', () => {
      replaceCurrentMatch(ctx.editor.view, replaceInputEl?.value ?? '');
      updateSearchCountBadge();
    });
    document.getElementById('replace-all-btn')?.addEventListener('click', () => {
      replaceAllMatches(ctx.editor.view, replaceInputEl?.value ?? '');
      updateSearchCountBadge();
    });
  };

  return { updateSearchCountBadge, openFindPanel, install };
}
