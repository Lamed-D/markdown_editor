/**
 * @fileoverview Tab model: the active tab, dirty tracking against the clean (saved) version,
 * switching / opening / closing tabs, saving, auto-save and reloading a file from disk.
 */
import { t } from '../../shared/i18n';
import { applyLineEnding, detectLineEnding, pushRecentPath, type LineEnding } from '../../shared/settings';
import { closeBlockSourceEditor, isBlockSourceEditorOpen } from '../editor/blockSourceEditor';
import { baseNameOf, notify } from './util';
import type { AppContext, EditorTab, TabsApi } from './context';

export function createTabs(ctx: AppContext): TabsApi {
  const { tabs, closedTabs, makeId } = ctx;
  const { filePathLabel, dirtyIndicator, tabListEl } = ctx.els;
  let autoSaveTimer: number | null = null;
  let lastWatchedKey = '';

  const getActiveTab = (): EditorTab => tabs.find((t) => t.id === ctx.activeTabId) ?? tabs[0];

  const getCurrentMarkdown = (): string => {
    return ctx.isSourceMode && ctx.sourceCm ? ctx.sourceCm.state.doc.toString() : ctx.editor.getMarkdown();
  };

  /** Recomputes `tab.dirty` against its clean version (undo back to the saved text → clean). */
  const refreshDirty = (tab: EditorTab, markdown: string) => {
    tab.dirty =
      typeof tab.cleanMarkdown !== 'string' || markdown !== tab.cleanMarkdown || tab.lineEnding !== tab.cleanLineEnding;
  };

  /** Records `markdown` as the tab's clean (saved) version. */
  const markClean = (tab: EditorTab, markdown: string) => {
    tab.cleanMarkdown = markdown;
    tab.cleanLineEnding = tab.lineEnding;
    tab.dirty = false;
  };

  /**
   * After `tab`'s text was loaded into the editor: a clean tab takes the rendered document as its
   * clean version (the serializer may normalize the file text); a dirty one has none.
   */
  const captureCleanBaseline = (tab: EditorTab) => {
    if (!tab.dirty) markClean(tab, ctx.editor.getMarkdown());
    else tab.cleanMarkdown ??= null;
  };

  const syncWindowContext = (tab: EditorTab) => {
    if (filePathLabel) {
      filePathLabel.textContent = tab.filePath ?? (tab.isGuide ? t('help.tabLabel', { title: tab.title }) : tab.title);
    }
    if (dirtyIndicator) {
      dirtyIndicator.textContent = tab.dirty ? t('status.unsaved') : '';
    }
    void window.editorAPI?.setWindowContext(tab.title, tab.filePath);
    // The document style can come from the front matter (`style: study`): follow the active tab.
    if (tab === getActiveTab()) ctx.view?.syncDocStyle(tab.content);
    syncUiState();
  };

  /** Mirrors UI state to the main process so native menu checkmarks/radios stay accurate. */
  const syncUiState = () => {
    const tab = getActiveTab();
    void window.editorAPI?.syncUiState?.({
      sourceMode: ctx.isSourceMode,
      focusMode: ctx.focusMode,
      typewriterMode: ctx.typewriterMode,
      readOnly: ctx.readOnlyMode,
      sidebarVisible: ctx.sidebarVisible,
      statusBar: ctx.currentSettings.showStatusBar,
      toolbar: ctx.currentSettings.showToolbar,
      tabBar: ctx.currentSettings.showTabBar,
      cleanView: ctx.cleanView,
      lineEnding: tab.lineEnding,
      hasFile: Boolean(tab.filePath)
    });
  };

  /** Keeps the main process watching every open file for external changes. */
  const syncWatchedFiles = () => {
    const paths = tabs.map((t) => t.filePath).filter((p): p is string => Boolean(p));
    const key = paths.join('|');
    if (key === lastWatchedKey) return;
    lastWatchedKey = key;
    void window.editorAPI?.watchFiles?.(paths);
  };

  /** Loads a tab into the editor, restoring its undo history when it was open before. */
  const loadTabIntoEditor = (tab: EditorTab) => {
    if (tab.state) {
      ctx.editor.setState(tab.state);
    } else {
      ctx.editor.setMarkdown(tab.content);
      if (tab.cleanMarkdown === undefined) captureCleanBaseline(tab);
    }
  };

  /** Captures the active tab's content and editor state before another tab takes the editor. */
  const stashActiveTab = () => {
    if (ctx.isSourceMode) ctx.source.toggleSourceMode();
    if (isBlockSourceEditorOpen()) closeBlockSourceEditor(true);
    const prev = getActiveTab();
    prev.content = ctx.editor.getMarkdown();
    prev.state = ctx.editor.getState();
  };

  /** Normalizes opened file text to LF for the editor and remembers the original line ending. */
  const normalizeIncoming = (content: string): { content: string; lineEnding: LineEnding } => ({
    content: applyLineEnding(content, 'lf'),
    lineEnding: content.includes('\r\n') ? detectLineEnding(content) : ctx.currentSettings.defaultLineEnding
  });

  const renderTabs = () => {
    syncWatchedFiles();
    if (!tabListEl) return;
    tabListEl.innerHTML = '';
    for (const tab of tabs) {
      const item = document.createElement('div');
      item.className = `tab-item ${tab.id === ctx.activeTabId ? 'is-active' : ''}`;
      item.dataset.tabId = tab.id;
      item.title = tab.filePath ?? tab.title;

      const label = document.createElement('span');
      label.className = 'tab-label';
      label.textContent = `${tab.dirty ? '● ' : ''}${tab.title}`;
      item.appendChild(label);

      if (tabs.length > 1) {
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'tab-close-btn';
        closeBtn.textContent = '×';
        closeBtn.title = t('tab.closeTip');
        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeTab(tab.id);
        });
        item.appendChild(closeBtn);
      }

      item.addEventListener('click', () => switchToTab(tab.id));
      tabListEl.appendChild(item);
    }
  };

  const switchToTab = (tabId: string) => {
    if (tabId === ctx.activeTabId) return;
    // Leave source mode BEFORE switching: toggling back writes into the *active* tab
    stashActiveTab();

    ctx.activeTabId = tabId;
    const nextTab = getActiveTab();
    syncWindowContext(nextTab);
    loadTabIntoEditor(nextTab);
    renderTabs();
    ctx.status.updateStats();
    ctx.outline.renderOutline();
    ctx.sidebar.renderFileTree();
    ctx.editor.view.focus();
  };

  const openInTab = (opts: {
    title: string;
    filePath: string | null;
    content: string;
    dirty?: boolean;
    isGuide?: boolean;
    encoding?: string;
  }) => {
    const incoming = normalizeIncoming(opts.content);
    if (opts.filePath) {
      ctx.recentFilePaths = pushRecentPath(ctx.recentFilePaths, opts.filePath, 30);
      const existing = tabs.find((t) => t.filePath === opts.filePath);
      if (existing) {
        switchToTab(existing.id);
        return;
      }
    }

    if (ctx.isSourceMode) ctx.source.toggleSourceMode();
    const active = getActiveTab();
    // Reuse clean empty untitled tab if appropriate
    if (!active.dirty && !active.filePath && !active.isGuide && ctx.editor.getMarkdown().trim() === '') {
      active.title = opts.title;
      active.filePath = opts.filePath;
      active.content = incoming.content;
      active.dirty = Boolean(opts.dirty);
      active.isGuide = opts.isGuide;
      active.lineEnding = incoming.lineEnding;
      active.encoding = opts.encoding;
      active.state = undefined;
      active.cleanMarkdown = undefined;
      syncWindowContext(active);
      ctx.editor.setMarkdown(incoming.content);
      captureCleanBaseline(active);
      renderTabs();
      ctx.status.updateStats();
      ctx.outline.renderOutline();
      ctx.sidebar.renderFileTree();
      return;
    }

    stashActiveTab();

    const created: EditorTab = {
      id: makeId(),
      title: opts.title,
      filePath: opts.filePath,
      content: incoming.content,
      dirty: Boolean(opts.dirty),
      isGuide: opts.isGuide,
      lineEnding: incoming.lineEnding,
      encoding: opts.encoding
    };
    tabs.push(created);
    ctx.activeTabId = created.id;
    syncWindowContext(created);
    ctx.editor.setMarkdown(created.content);
    captureCleanBaseline(created);
    renderTabs();
    ctx.status.updateStats();
    ctx.outline.renderOutline();
    ctx.sidebar.renderFileTree();
    // No focus here: a freshly opened document should not show a caret (and the `# ` / h1 hint)
    // on its first line; the first click places the caret where the user wants it.
  };

  const closeTab = (tabId: string) => {
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const target = tabs[idx];
    if (target.dirty && !window.confirm(t('dialog.closeUnsaved', { title: target.title }))) {
      return;
    }
    if (ctx.isSourceMode && tabId === ctx.activeTabId) ctx.source.toggleSourceMode();
    if (!target.isGuide) {
      const content = tabId === ctx.activeTabId ? ctx.editor.getMarkdown() : target.content;
      if (target.filePath || content.trim()) {
        closedTabs.push({ title: target.title, filePath: target.filePath, content });
        if (closedTabs.length > 20) closedTabs.shift();
      }
    }
    if (tabs.length === 1) {
      target.title = t('doc.untitled');
      target.filePath = null;
      target.content = '';
      target.dirty = false;
      target.isGuide = false;
      target.state = undefined;
      target.lineEnding = ctx.currentSettings.defaultLineEnding;
      target.encoding = undefined;
      target.cleanMarkdown = undefined;
      ctx.editor.setMarkdown('');
      captureCleanBaseline(target);
      syncWindowContext(target);
      renderTabs();
      ctx.status.updateStats();
      ctx.outline.renderOutline();
      ctx.sidebar.renderFileTree();
      return;
    }

    tabs.splice(idx, 1);
    if (ctx.activeTabId === tabId) {
      const next = tabs[Math.max(0, idx - 1)];
      ctx.activeTabId = next.id;
      loadTabIntoEditor(next);
      syncWindowContext(next);
      ctx.status.updateStats();
      ctx.outline.renderOutline();
      ctx.sidebar.renderFileTree();
    }
    renderTabs();
    ctx.drafts.scheduleDraftPersist();
  };

  /**
   * Saves a tab (active or background). Returns false when nothing was written: the user
   * cancelled, the write failed, or a `background` save (autosave) would have needed a dialog.
   */
  const saveTab = async (tab: EditorTab, saveAs: boolean, background = false): Promise<boolean> => {
    const isActive = tab.id === ctx.activeTabId;
    const markdown = isActive ? getCurrentMarkdown() : tab.content;
    const res = await window.editorAPI?.saveFile(
      applyLineEnding(markdown, tab.lineEnding),
      tab.filePath,
      saveAs,
      background
    );
    if (!res) return false;
    tab.filePath = res.filePath;
    tab.title = baseNameOf(res.filePath);
    // The text may have been edited while the file was being written: what was saved is the
    // clean version, but the tab is clean only if it still holds that text.
    const current = tab.id === ctx.activeTabId ? getCurrentMarkdown() : tab.content;
    tab.content = current;
    markClean(tab, markdown);
    if (current !== markdown) refreshDirty(tab, current);
    tab.isGuide = false;
    if (res.encodingFallback && tab.encoding) {
      notify(t('dialog.encodingFallbackTitle'), t('dialog.encodingFallback', { encoding: tab.encoding.toUpperCase() }));
    }
    tab.encoding = res.encoding ?? 'utf-8';
    if (isActive) syncWindowContext(tab);
    renderTabs();
    ctx.drafts.scheduleDraftPersist();
    if (ctx.currentFolderRoot && window.editorAPI?.refreshFolder) {
      ctx.currentTree = await window.editorAPI.refreshFolder(ctx.currentFolderRoot);
      ctx.sidebar.renderFileTree();
    }
    return true;
  };

  const saveActiveTab = (saveAs: boolean) => saveTab(getActiveTab(), saveAs);

  const scheduleAutoSave = () => {
    if (!ctx.currentSettings.autoSave) return;
    if (autoSaveTimer !== null) window.clearTimeout(autoSaveTimer);
    autoSaveTimer = window.setTimeout(() => {
      autoSaveTimer = null;
      for (const tab of tabs) {
        if (tab.dirty && tab.filePath && !tab.isGuide) void saveTab(tab, false, true);
      }
    }, 1500);
  };

  const reloadTabFromDisk = async (tab: EditorTab, encoding?: string | null) => {
    if (!tab.filePath || !window.editorAPI?.readFile) return;
    const res = await window.editorAPI.readFile(tab.filePath, encoding ?? null);
    if ('error' in res) {
      notify(t('dialog.reloadFailed'), t('dialog.cannotReadFile', { path: tab.filePath }), res.error);
      return;
    }
    const incoming = normalizeIncoming(res.content);
    tab.content = incoming.content;
    tab.lineEnding = incoming.lineEnding;
    tab.encoding = res.encoding;
    tab.dirty = false;
    tab.state = undefined;
    tab.cleanMarkdown = undefined;
    if (tab.id === ctx.activeTabId) {
      ctx.source.ensureRenderedView();
      ctx.editor.setMarkdown(tab.content);
      captureCleanBaseline(tab);
      syncWindowContext(tab);
      ctx.status.updateStats();
      ctx.outline.renderOutline();
    }
    renderTabs();
    ctx.drafts.scheduleDraftPersist();
  };

  return {
    getActiveTab,
    getCurrentMarkdown,
    refreshDirty,
    markClean,
    captureCleanBaseline,
    syncWindowContext,
    syncUiState,
    loadTabIntoEditor,
    stashActiveTab,
    normalizeIncoming,
    renderTabs,
    switchToTab,
    openInTab,
    closeTab,
    saveTab,
    saveActiveTab,
    scheduleAutoSave,
    reloadTabFromDisk
  };
}
