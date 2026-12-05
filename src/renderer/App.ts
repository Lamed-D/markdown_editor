/**
 * @fileoverview Renderer application controller managing multi-tab documents,
 * Korean sidebar (file tree, live outline, folder/document search), find/replace bar,
 * focus/typewriter/read-only/source modes, theme switching, and draft recovery.
 */

// Must stay the first import: sets the UI language before other modules evaluate.
import './initLocale';
import { history as cmHistory, historyKeymap, redo as cmRedo, undo as cmUndo } from '@codemirror/commands';
import { appDefaultKeymap } from './editor/cmKeymaps';
import { markdown as cmMarkdown } from '@codemirror/lang-markdown';
import { EditorState as CMState } from '@codemirror/state';
import { EditorView as CMView, keymap as cmKeymap, lineNumbers } from '@codemirror/view';
// Open Sans (SIL OFL 1.1) bundled for the default GitHub-like theme, works offline
import '@fontsource/open-sans/400.css';
import '@fontsource/open-sans/400-italic.css';
import '@fontsource/open-sans/600.css';
import '@fontsource/open-sans/700.css';
import './styles/editor.css';
import './styles/markers.css';
import type { FileTreeNode, FolderSearchHit, PandocExportFormat } from '../preload/index';
import {
  FILE_SORT_MODES,
  flattenMarkdownFiles,
  isDocumentFile,
  shortenPathStart,
  sortFileTree,
  type FileSortMode,
  type FileSortOptions,
  type FileViewMode
} from '../shared/fileView';
import { getHelpGuide, getSampleDoc, isHelpGuideId, type HelpGuideId } from '../shared/helpGuides';
import { getLocale, isLocale, resolveLocale, t, type Locale } from '../shared/i18n';
import {
  applyLineEnding,
  DEFAULT_SETTINGS,
  detectLineEnding,
  mergeAppSettings,
  normalizeSpellcheckLanguages,
  normalizeThemeId,
  pushRecentPath,
  themeLabel,
  type AppSettings,
  type LanguageSetting,
  type LineEnding
} from '../shared/settings';
import { applyDomI18n } from './i18nDom';
import type { EditorState } from '../core/editor';
import { createMarkdownEditor, type EditorAction, type MarkdownEditorController } from './editor/createEditor';
import { closeBlockSourceEditor, isBlockSourceEditorOpen } from './editor/blockSourceEditor';
import {
  docPosToSourceOffset,
  parseMarkdownWithLines,
  serializeDocumentWithMap,
  sourceOffsetToDocPos,
  sourceOffsetToParsedDocPos,
  type SourceMap
} from './editor/markdown/sourceMap';
import { THEME_CHANGED_EVENT } from './editor/nodeviews/codeBlockView';
import { createShortcutController } from './shortcutEditor';
import { showPromptDialog } from './promptDialog';
import { installContextMenus } from './contextMenus';
import { installTooltips } from './ui/tooltip';
import { isMenuOpen, item, openMenu, sep, submenu } from './ui/menu';
import { iconSvg, sortIconSvg, type IconName } from './ui/icons';
import { texToMathML } from './editor/math/mathjaxEngine';
import { autoIndentActiveCodeBlock } from './editor/nodeviews/codeBlockView';
import { parseCodeMeta } from './editor/codeBlockMeta';
import { getLastActiveMath } from './editor/nodeviews/mathView';
import { ensureMathJax } from './editor/math/mathjaxEngine';
import {
  clearSearch,
  findMatchesInDoc,
  getSearchSummary,
  replaceAllMatches,
  replaceCurrentMatch,
  searchPluginKey,
  stepSearchMatch,
  updateSearchQuery
} from './editor/plugins/searchPlugin';
import { getSourceSnapshot } from './editor/plugins/sourceSnapshotPlugin';

interface EditorTab {
  id: string;
  title: string;
  filePath: string | null;
  content: string;
  dirty: boolean;
  /**
   * The document as the editor rendered it right after opening / saving: `dirty` is recomputed
   * against it on every change, so undoing back to the saved text clears the unsaved mark.
   * `undefined` = capture on the next load into the editor; `null` = no clean version (dirty
   * until saved, e.g. a restored draft).
   */
  cleanMarkdown?: string | null;
  /** Line ending of the clean version (changing it alone also makes the tab dirty). */
  cleanLineEnding?: LineEnding;
  isGuide?: boolean;
  /** Saved editor state (document + undo history) while the tab is in the background. */
  state?: EditorState;
  /** Line ending written on save (detected on open; Edit → Line Endings). */
  lineEnding: LineEnding;
  /** Text encoding the file was read with; saving keeps it. */
  encoding?: string;
}

interface ClosedTabRecord {
  title: string;
  filePath: string | null;
  content: string;
}

interface DraftSnapshot {
  savedAt: number;
  tabs: Array<{ title: string; filePath: string | null; content: string }>;
}

const DRAFT_STORAGE_KEY = 'md_editor_unsaved_drafts_v1';

/**
 * Per-window snapshot of every open tab, written to sessionStorage right before a reload for a UI
 * language change and consumed on the next boot, so the reload loses no work (dirty or not).
 */
const RELOAD_SESSION_KEY = 'md_editor_reload_session_v1';

interface ReloadSessionSnapshot {
  savedAt: number;
  activeIndex: number;
  folderRoot: string | null;
  /** The "restore drafts" banner was still showing (its drafts are left untouched in localStorage). */
  pendingDraftBanner?: boolean;
  tabs: Array<{
    title: string;
    filePath: string | null;
    content: string;
    dirty: boolean;
    lineEnding: LineEnding;
    encoding?: string;
  }>;
}

/** Reads and removes the reload snapshot (only honoured when fresh, i.e. written by this reload). */
function takeReloadSession(): ReloadSessionSnapshot | null {
  try {
    const raw = sessionStorage.getItem(RELOAD_SESSION_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(RELOAD_SESSION_KEY);
    const parsed = JSON.parse(raw) as ReloadSessionSnapshot;
    if (!parsed || !Array.isArray(parsed.tabs)) return null;
    if (Date.now() - (parsed.savedAt ?? 0) > 60_000) return null;
    return parsed;
  } catch {
    return null;
  }
}
const FILE_VIEW_MODE_STORAGE_KEY = 'md_editor_file_view_mode_v1';
const FILE_SORT_STORAGE_KEY = 'md_editor_file_sort_v1';

const FILE_SORT_OPTS_STORAGE_KEY = 'md_editor_file_sort_opts_v1';

function readStoredSortOptions(): Required<FileSortOptions> {
  try {
    const raw = JSON.parse(localStorage.getItem(FILE_SORT_OPTS_STORAGE_KEY) ?? '{}') as FileSortOptions;
    return { reverse: raw.reverse === true, groupFolders: raw.groupFolders !== false };
  } catch {
    return { reverse: false, groupFolders: true };
  }
}

function readStoredSortMode(): FileSortMode {
  try {
    const v = localStorage.getItem(FILE_SORT_STORAGE_KEY);
    return FILE_SORT_MODES.includes(v as FileSortMode) ? (v as FileSortMode) : 'natural';
  } catch {
    return 'natural';
  }
}

/** Preferred OS/browser languages, used to resolve the `auto` language setting. */
function systemLanguages(): string[] {
  return typeof navigator !== 'undefined' ? [...(navigator.languages ?? []), navigator.language] : [];
}

/** "1분 5초" / "1 min 5 s" (minutes omitted when zero). */
function formatReadingTime(minutes: number, seconds: number): string {
  return minutes > 0 ? t('stats.minSec', { min: minutes, sec: seconds }) : t('stats.sec', { sec: seconds });
}

function baseNameOf(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

function resolveInitialDocument(): { title: string; label: string; content: string; isGuide: boolean } {
  const params = new URLSearchParams(window.location.search);
  const guideParam = params.get('guide');
  if (params.get('blank') === '1') {
    return { title: t('doc.untitled'), label: t('doc.untitled'), content: '', isGuide: false };
  }
  if (isHelpGuideId(guideParam)) {
    const guide = getHelpGuide(guideParam);
    document.title = t('doc.windowTitle', { title: guide.title, app: t('app.name') });
    return {
      title: guide.title,
      label: t('help.tabLabel', { title: guide.title }),
      content: guide.content,
      isGuide: true
    };
  }
  return {
    title: t('doc.untitled'),
    label: t('doc.untitled'),
    content: getSampleDoc(),
    isGuide: false
  };
}

function bootstrap(): void {
  // Translate the static markup first: the tooltip system (installed further below) moves `title`
  // attributes to `data-tip` on hover, so titles must already be in the UI language by then.
  applyDomI18n();
  document.querySelectorAll<HTMLOptionElement>('#set-theme option').forEach((opt) => {
    opt.textContent = themeLabel(normalizeThemeId(opt.value));
  });

  const writeEl = document.getElementById('write');
  const sourceHost = document.getElementById('source-host');
  const editorScrollEl = document.getElementById('editor-scroll');
  const wordCountLabel = document.getElementById('word-count-label');
  const filePathLabel = document.getElementById('file-path-label');
  const dirtyIndicator = document.getElementById('dirty-indicator');
  const btnSourceToggle = document.getElementById('btn-source-toggle');
  const btnHelpMenu = document.getElementById('btn-help-menu');
  const helpDropdownMenu = document.getElementById('help-dropdown-menu');

  const sidebarEl = document.getElementById('app-sidebar');
  const sidebarResizerEl = document.getElementById('sidebar-resizer');
  const tabListEl = document.getElementById('tab-list');
  const outlineListEl = document.getElementById('outline-list');
  const fileTreeHostEl = document.getElementById('file-tree-host');
  const sidebarFolderLabel = document.getElementById('sidebar-folder-label');
  const sidebarSearchInput = document.getElementById('sidebar-search-input') as HTMLInputElement | null;
  const sidebarSearchResultsEl = document.getElementById('sidebar-search-results');

  const searchPanelEl = document.getElementById('md-searchpanel');
  const searchInputEl = document.getElementById('search-input') as HTMLInputElement | null;
  const replaceRowEl = document.getElementById('replace-row');
  const replaceInputEl = document.getElementById('replace-input') as HTMLInputElement | null;
  const searchCountEl = document.getElementById('search-count');

  const draftBannerEl = document.getElementById('draft-banner');
  const themeSelectEl = document.getElementById('theme-select') as HTMLSelectElement | null;
  const wordCountPopover = document.getElementById('word-count-popover');
  const quickOpenBackdrop = document.getElementById('quick-open-overlay');
  const quickOpenInput = document.getElementById('quick-open-input') as HTMLInputElement | null;
  const quickOpenList = document.getElementById('quick-open-list');
  const settingsModal = document.getElementById('settings-modal');

  if (!writeEl || !sourceHost) return;

  const initialDoc = resolveInitialDocument();
  // Tabs carried over a reload for a UI language change (see reloadForLocale)
  const reloadSession = initialDoc.isGuide ? null : takeReloadSession();
  let nextTabId = 1;
  const makeId = () => `tab-${nextTabId++}`;

  const tabs: EditorTab[] =
    reloadSession && reloadSession.tabs.length > 0
      ? reloadSession.tabs.map((s) => ({
          id: makeId(),
          title: s.title,
          filePath: s.filePath,
          content: s.content,
          dirty: s.dirty,
          isGuide: false,
          lineEnding: s.lineEnding === 'crlf' ? 'crlf' : 'lf',
          encoding: s.encoding
        }))
      : [
          {
            id: makeId(),
            title: initialDoc.title,
            filePath: null,
            content: initialDoc.content,
            dirty: false,
            isGuide: initialDoc.isGuide,
            lineEnding: 'lf'
          }
        ];
  const closedTabs: ClosedTabRecord[] = [];
  let lastExportKind: string | null = null;
  let autoSaveTimer: number | null = null;
  let lastWatchedKey = '';
  let activeTabId =
    tabs[Math.min(Math.max(0, Math.trunc(Number(reloadSession?.activeIndex) || 0)), tabs.length - 1)].id;

  let isSourceMode = false;
  let sourceCm: CMView | null = null;
  /** Rendered state and source map captured when entering source mode (restored if unedited). */
  let sourceEntry: { state: EditorState; map: SourceMap } | null = null;
  let currentFolderRoot: string | null = null;
  let currentTree: FileTreeNode[] = [];
  const collapsedDirs = new Set<string>();
  let fileViewMode: FileViewMode = localStorage.getItem(FILE_VIEW_MODE_STORAGE_KEY) === 'tree' ? 'tree' : 'list';
  let fileSortMode: FileSortMode = readStoredSortMode();
  const fileSortOpts: Required<FileSortOptions> = readStoredSortOptions();
  const btnFileViewList = document.getElementById('btn-file-view-list');
  const btnFileViewTree = document.getElementById('btn-file-view-tree');

  let focusMode = false;
  let typewriterMode = false;
  let readOnlyMode = false;
  let sidebarVisible = !initialDoc.isGuide;
  /** View → Clean View: toolbar, tab bar, status bar, sidebar and window menu bar hidden. */
  let cleanView = false;
  let sidebarBeforeClean = sidebarVisible;
  let sidebarSearchCase = false;
  let sidebarSearchRegex = false;
  let findCase = false;
  let findWord = false;
  let findRegex = false;
  let draftSaveTimer: number | null = null;
  let currentSettings: AppSettings = mergeAppSettings(DEFAULT_SETTINGS);
  let recentFilePaths: string[] = [];

  const getActiveTab = (): EditorTab => tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  const getCurrentMarkdown = (): string => {
    return isSourceMode && sourceCm ? sourceCm.state.doc.toString() : editor.getMarkdown();
  };

  /**
   * Selected text in source mode, or the whole text with nothing selected. Read from the editor
   * state: CodeMirror only renders the lines near the screen, so the browser's own selection
   * misses the rest of a long selection.
   */
  const sourceSelectionText = (): string => {
    if (!sourceCm) return '';
    const { state } = sourceCm;
    const parts = state.selection.ranges.filter((r) => !r.empty).map((r) => state.sliceDoc(r.from, r.to));
    return parts.length ? parts.join(state.lineBreak) : state.doc.toString();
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
    if (!tab.dirty) markClean(tab, editor.getMarkdown());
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
    syncUiState();
  };

  /** Mirrors UI state to the main process so native menu checkmarks/radios stay accurate. */
  const syncUiState = () => {
    const tab = getActiveTab();
    void window.editorAPI?.syncUiState?.({
      sourceMode: isSourceMode,
      focusMode,
      typewriterMode,
      readOnly: readOnlyMode,
      sidebarVisible,
      statusBar: currentSettings.showStatusBar,
      toolbar: currentSettings.showToolbar,
      tabBar: currentSettings.showTabBar,
      cleanView,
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
      editor.setState(tab.state);
    } else {
      editor.setMarkdown(tab.content);
      if (tab.cleanMarkdown === undefined) captureCleanBaseline(tab);
    }
  };

  /** Captures the active tab's content and editor state before another tab takes the editor. */
  const stashActiveTab = () => {
    if (isSourceMode) toggleSourceMode();
    if (isBlockSourceEditorOpen()) closeBlockSourceEditor(true);
    const prev = getActiveTab();
    prev.content = editor.getMarkdown();
    prev.state = editor.getState();
  };

  /** Normalizes opened file text to LF for the editor and remembers the original line ending. */
  const normalizeIncoming = (content: string): { content: string; lineEnding: LineEnding } => ({
    content: applyLineEnding(content, 'lf'),
    lineEnding: content.includes('\r\n') ? detectLineEnding(content) : currentSettings.defaultLineEnding
  });

  const scheduleDraftPersist = () => {
    if (initialDoc.isGuide) return;
    if (draftSaveTimer !== null) window.clearTimeout(draftSaveTimer);
    draftSaveTimer = window.setTimeout(() => {
      const current = getActiveTab();
      current.content = getCurrentMarkdown();
      const unsaved = tabs
        .filter((t) => t.dirty && !t.isGuide)
        .map((t) => ({ title: t.title, filePath: t.filePath, content: t.content }));
      if (unsaved.length > 0) {
        const snapshot: DraftSnapshot = { savedAt: Date.now(), tabs: unsaved };
        localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(snapshot));
      } else {
        localStorage.removeItem(DRAFT_STORAGE_KEY);
      }
    }, 1000);
  };

  const renderTabs = () => {
    syncWatchedFiles();
    if (!tabListEl) return;
    tabListEl.innerHTML = '';
    for (const tab of tabs) {
      const item = document.createElement('div');
      item.className = `tab-item ${tab.id === activeTabId ? 'is-active' : ''}`;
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

  const renderOutline = () => {
    if (!outlineListEl) return;
    const headings = editor.getHeadings();
    const curPos = editor.view.state.selection.from;
    outlineListEl.innerHTML = '';

    if (headings.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.textContent = t('sidebar.noHeadings');
      outlineListEl.appendChild(empty);
      return;
    }

    let activePos = -1;
    for (const h of headings) {
      if (h.pos <= curPos) activePos = h.pos;
    }

    const minLevel = Math.min(...headings.map((h) => h.level));
    for (const h of headings) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `outline-item ${h.pos === activePos ? 'is-active' : ''}`;
      btn.dataset.pos = String(h.pos);
      btn.style.paddingLeft = `${10 + (h.level - minLevel) * 14}px`;
      btn.textContent = h.text;
      btn.title = h.text;
      btn.addEventListener('click', () => {
        if (isSourceMode) toggleSourceMode();
        editor.scrollToPos(h.pos);
      });
      outlineListEl.appendChild(btn);
    }
  };

  const updateStats = () => {
    const stats = editor.getStats();
    if (wordCountLabel) {
      wordCountLabel.textContent = t('status.wordCount', { words: stats.words, chars: stats.charsNoSpace });
    }
    const setText = (id: string, val: string | number) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };
    setText('wc-words', stats.words);
    setText('wc-chars-nospace', stats.charsNoSpace);
    setText('wc-chars', stats.chars);
    setText('wc-lines', stats.lines);
    setText('wc-reading-time', formatReadingTime(stats.minutes, stats.seconds));

    const selSec = document.getElementById('wc-selection-section');
    if (selSec) {
      const hasSel = stats.selectedChars > 0 || stats.selectedWords > 0;
      selSec.hidden = !hasSel;
      if (hasSel) {
        setText('wc-sel-words', stats.selectedWords);
        setText('wc-sel-chars', stats.selectedChars);
        setText('wc-sel-lines', stats.selectedLines);
      }
    }
  };

  const updateSearchCountBadge = () => {
    if (!searchCountEl) return;
    const { current, total } = getSearchSummary(editor.view.state);
    searchCountEl.textContent = `${current} / ${total}`;
  };

  // The outline and the word count walk the whole document. One edit reports both a content
  // and a selection change, and key repeat produces several edits per frame: refresh them once
  // per frame instead of two or more times per keystroke.
  let chromeRefreshQueued = false;
  const scheduleChromeRefresh = () => {
    if (chromeRefreshQueued) return;
    chromeRefreshQueued = true;
    requestAnimationFrame(() => {
      chromeRefreshQueued = false;
      renderOutline();
      updateStats();
    });
  };

  const editor: MarkdownEditorController = createMarkdownEditor(writeEl, getActiveTab().content, {
    scrollContainer: editorScrollEl,
    getActiveFilePath: () => getActiveTab().filePath,
    onChange: (md) => {
      const tab = getActiveTab();
      tab.content = md;
      refreshDirty(tab, md);
      syncWindowContext(tab);
      renderTabs();
      scheduleChromeRefresh();
      updateSearchCountBadge();
      scheduleDraftPersist();
      scheduleAutoSave();
    },
    onSelectionChange: () => scheduleChromeRefresh()
  });
  captureCleanBaseline(getActiveTab());

  /**
   * Runs `align` now and once more after async content (CodeMirror measuring, MathJax, mermaid,
   * images) has settled — unless the view was scrolled in between (e.g. an outline jump).
   */
  const alignScrollTwice = (align: () => void) => {
    align();
    const settled = editorScrollEl?.scrollTop ?? 0;
    requestAnimationFrame(() => {
      if ((editorScrollEl?.scrollTop ?? 0) !== settled) return;
      align();
      const again = editorScrollEl?.scrollTop ?? 0;
      window.setTimeout(() => {
        if ((editorScrollEl?.scrollTop ?? 0) === again) align();
      }, 300);
    });
  };

  const toggleSourceMode = () => {
    // Keep edits made in a block source panel before the document is re-read.
    if (isBlockSourceEditorOpen()) closeBlockSourceEditor(true);
    isSourceMode = !isSourceMode;
    if (isSourceMode) {
      // Remember what is on screen and where the cursor is, in rendered terms.
      const anchor = editor.getViewportAnchor();
      const entryState = editor.getState();
      // The text a save writes: unedited blocks as they were read, not the normalized form.
      const map = serializeDocumentWithMap(entryState.doc, getSourceSnapshot(entryState));
      const md = map.markdown;
      sourceEntry = { state: entryState, map };
      const cursorOffset = docPosToSourceOffset(map, entryState.selection.head);
      getActiveTab().content = md;
      writeEl.style.display = 'none';
      sourceHost.style.display = 'block';
      sourceCm?.destroy();
      sourceCm = new CMView({
        parent: sourceHost,
        state: CMState.create({
          doc: md,
          selection: { anchor: Math.min(cursorOffset, md.length) },
          extensions: [
            lineNumbers(),
            cmMarkdown(),
            cmHistory(),
            CMView.lineWrapping,
            cmKeymap.of([...historyKeymap, ...appDefaultKeymap]),
            CMView.updateListener.of((u) => {
              if (u.docChanged) {
                const tab = getActiveTab();
                tab.content = u.state.doc.toString();
                refreshDirty(tab, tab.content);
                syncWindowContext(tab);
                renderTabs();
                scheduleDraftPersist();
              }
            })
          ]
        })
      });
      sourceCm.focus();
      if (anchor && editorScrollEl) {
        const anchorOffset = Math.min(docPosToSourceOffset(map, anchor.pos), md.length);
        const cm = sourceCm;
        alignScrollTwice(() => {
          if (sourceCm !== cm) return;
          const lineTop = cm.lineBlockAt(anchorOffset).top + cm.documentTop;
          editorScrollEl.scrollTop += lineTop - editorScrollEl.getBoundingClientRect().top - anchor.offsetPx;
        });
      }
      if (btnSourceToggle) btnSourceToggle.textContent = t('toolbar.renderedMode');
    } else {
      const md = sourceCm ? sourceCm.state.doc.toString() : editor.getMarkdown();
      // Cursor and the source line shown at the top, in source terms.
      let cursorOffset = 0;
      let topOffset: number | null = null;
      let topPx = 0;
      if (sourceCm && editorScrollEl) {
        cursorOffset = sourceCm.state.selection.main.head;
        const containerTop = editorScrollEl.getBoundingClientRect().top;
        const block = sourceCm.lineBlockAtHeight(Math.max(0, containerTop - sourceCm.documentTop + 2));
        topOffset = block.from;
        topPx = block.top + sourceCm.documentTop - containerTop;
      }
      sourceCm?.destroy();
      sourceCm = null;
      sourceHost.style.display = 'none';
      writeEl.style.display = 'block';

      let toDocPos: (offset: number) => number;
      const entry = sourceEntry;
      sourceEntry = null;
      if (entry && md === entry.map.markdown) {
        // Unedited: restore the exact rendered state (keeps undo history and node views).
        editor.setState(entry.state);
        toDocPos = (offset) => sourceOffsetToDocPos(entry.map, offset);
      } else {
        editor.setMarkdown(md);
        const parsed = parseMarkdownWithLines(md);
        toDocPos = (offset) => sourceOffsetToParsedDocPos(parsed.doc, parsed.topLines, md, offset);
      }
      getActiveTab().content = md;
      updateStats();
      renderOutline();
      editor.setCursor(toDocPos(cursorOffset));
      if (topOffset !== null) {
        const topPos = toDocPos(topOffset);
        alignScrollTwice(() => editor.scrollPosToOffset(topPos, topPx));
      }
      if (btnSourceToggle) btnSourceToggle.textContent = t('toolbar.sourceMode');
    }
    document.getElementById('btn-status-source')?.classList.toggle('is-active', isSourceMode);
    syncUiState();
  };

  const switchToTab = (tabId: string) => {
    if (tabId === activeTabId) return;
    // Leave source mode BEFORE switching: toggling back writes into the *active* tab
    stashActiveTab();

    activeTabId = tabId;
    const nextTab = getActiveTab();
    syncWindowContext(nextTab);
    loadTabIntoEditor(nextTab);
    renderTabs();
    updateStats();
    renderOutline();
    renderFileTree();
    editor.view.focus();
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
      recentFilePaths = pushRecentPath(recentFilePaths, opts.filePath, 30);
      const existing = tabs.find((t) => t.filePath === opts.filePath);
      if (existing) {
        switchToTab(existing.id);
        return;
      }
    }

    if (isSourceMode) toggleSourceMode();
    const active = getActiveTab();
    // Reuse clean empty untitled tab if appropriate
    if (!active.dirty && !active.filePath && !active.isGuide && editor.getMarkdown().trim() === '') {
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
      editor.setMarkdown(incoming.content);
      captureCleanBaseline(active);
      renderTabs();
      updateStats();
      renderOutline();
      renderFileTree();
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
    activeTabId = created.id;
    syncWindowContext(created);
    editor.setMarkdown(created.content);
    captureCleanBaseline(created);
    renderTabs();
    updateStats();
    renderOutline();
    renderFileTree();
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
    if (isSourceMode && tabId === activeTabId) toggleSourceMode();
    if (!target.isGuide) {
      const content = tabId === activeTabId ? editor.getMarkdown() : target.content;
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
      target.lineEnding = currentSettings.defaultLineEnding;
      target.encoding = undefined;
      target.cleanMarkdown = undefined;
      editor.setMarkdown('');
      captureCleanBaseline(target);
      syncWindowContext(target);
      renderTabs();
      updateStats();
      renderOutline();
      renderFileTree();
      return;
    }

    tabs.splice(idx, 1);
    if (activeTabId === tabId) {
      const next = tabs[Math.max(0, idx - 1)];
      activeTabId = next.id;
      loadTabIntoEditor(next);
      syncWindowContext(next);
      updateStats();
      renderOutline();
      renderFileTree();
    }
    renderTabs();
    scheduleDraftPersist();
  };

  /**
   * Saves a tab (active or background). Returns false when nothing was written: the user
   * cancelled, the write failed, or a `background` save (autosave) would have needed a dialog.
   */
  const saveTab = async (tab: EditorTab, saveAs: boolean, background = false): Promise<boolean> => {
    const isActive = tab.id === activeTabId;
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
    const current = tab.id === activeTabId ? getCurrentMarkdown() : tab.content;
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
    scheduleDraftPersist();
    if (currentFolderRoot && window.editorAPI?.refreshFolder) {
      currentTree = await window.editorAPI.refreshFolder(currentFolderRoot);
      renderFileTree();
    }
    return true;
  };

  const saveActiveTab = (saveAs: boolean) => saveTab(getActiveTab(), saveAs);

  const scheduleAutoSave = () => {
    if (!currentSettings.autoSave) return;
    if (autoSaveTimer !== null) window.clearTimeout(autoSaveTimer);
    autoSaveTimer = window.setTimeout(() => {
      autoSaveTimer = null;
      for (const tab of tabs) {
        if (tab.dirty && tab.filePath && !tab.isGuide) void saveTab(tab, false, true);
      }
    }, 1500);
  };

  const openFolderItem = async (filePath: string) => {
    const opened = await window.editorAPI?.readFolderFile(filePath);
    if (opened) {
      openInTab({
        title: baseNameOf(opened.filePath),
        filePath: opened.filePath,
        content: opened.content,
        encoding: opened.encoding
      });
      renderFileTree();
    }
  };

  const renderFileTreeNodes = (nodes: FileTreeNode[], depth: number): HTMLElement => {
    const ul = document.createElement('ul');
    ul.className = 'file-tree-list';
    for (const node of nodes) {
      const li = document.createElement('li');
      li.className = 'file-tree-entry';
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `file-tree-row ${node.path === getActiveTab().filePath ? 'is-selected' : ''}`;
      row.style.paddingLeft = `${8 + depth * 14}px`;
      row.dataset.path = node.path;
      row.dataset.kind = node.isDirectory ? 'dir' : 'file';
      const nameSpan = document.createElement('span');
      nameSpan.className = 'file-tree-name';
      nameSpan.textContent = node.name;

      if (node.isDirectory) {
        const isCollapsed = collapsedDirs.has(node.path);
        row.innerHTML = `<span class="file-tree-caret">${iconSvg(isCollapsed ? 'caretRight' : 'caretDown', 13)}</span>${iconSvg(isCollapsed ? 'folder' : 'folderOpen', 15)}`;
        row.appendChild(nameSpan);
        row.addEventListener('click', () => {
          if (collapsedDirs.has(node.path)) collapsedDirs.delete(node.path);
          else collapsedDirs.add(node.path);
          renderFileTree();
        });
        li.appendChild(row);
        if (!isCollapsed && node.children && node.children.length > 0) {
          li.appendChild(renderFileTreeNodes(node.children, depth + 1));
        }
      } else {
        row.innerHTML = `<span class="file-tree-caret"></span>${iconSvg('file', 15)}`;
        row.appendChild(nameSpan);
        row.title = node.path;
        row.addEventListener('click', () => void openFolderItem(node.path));
        li.appendChild(row);
      }
      ul.appendChild(li);
    }
    return ul;
  };

  const renderMarkdownPathList = (rootPath: string): HTMLElement | null => {
    const items = flattenMarkdownFiles(currentTree, rootPath, fileSortMode, fileSortOpts);
    if (sidebarFolderLabel) {
      sidebarFolderLabel.textContent = `${baseNameOf(rootPath)} (${items.length})`;
      sidebarFolderLabel.title = rootPath;
    }
    if (items.length === 0) return null;

    const ul = document.createElement('ul');
    ul.className = 'md-path-list';
    const activePath = getActiveTab().filePath;
    for (const item of items) {
      const li = document.createElement('li');
      li.className = 'md-path-entry';

      const row = document.createElement('button');
      row.type = 'button';
      row.className = `md-path-item ${item.fullPath === activePath ? 'is-selected' : ''}`;
      row.title = item.fullPath;
      row.dataset.path = item.fullPath;
      row.dataset.kind = 'file';

      const titleEl = document.createElement('div');
      titleEl.className = 'md-path-title';
      const nameEl = document.createElement('span');
      nameEl.className = 'md-path-name';
      nameEl.textContent = item.stem;
      const extEl = document.createElement('span');
      extEl.className = 'md-path-ext';
      extEl.textContent = item.ext;
      titleEl.append(nameEl, extEl);

      const dirEl = document.createElement('div');
      dirEl.className = 'md-path-dir';
      dirEl.textContent = item.folderPath;

      row.append(titleEl, dirEl);
      row.addEventListener('click', () => void openFolderItem(item.fullPath));
      li.appendChild(row);
      ul.appendChild(li);
    }
    return ul;
  };

  const syncFileViewModeButtons = () => {
    btnFileViewList?.classList.toggle('is-active', fileViewMode === 'list');
    btnFileViewTree?.classList.toggle('is-active', fileViewMode === 'tree');
  };

  const setFileViewMode = (mode: FileViewMode) => {
    fileViewMode = mode;
    localStorage.setItem(FILE_VIEW_MODE_STORAGE_KEY, mode);
    syncFileViewModeButtons();
    renderFileTree();
  };

  /** Empty file pane: short hint, an "open folder" button and quick links to recent folders. */
  const renderNoFolderState = (): HTMLElement => {
    const box = document.createElement('div');
    box.className = 'sidebar-empty-state';
    const icon = document.createElement('div');
    icon.className = 'sidebar-empty-icon';
    icon.innerHTML = iconSvg('folderOpen', 30);
    const msg = document.createElement('div');
    msg.className = 'sidebar-empty-msg';
    msg.textContent = t('sidebar.noFolder');
    const hint = document.createElement('div');
    hint.className = 'sidebar-empty-hint';
    hint.textContent = t('sidebar.noFolderHint');
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'sidebar-empty-btn';
    openBtn.textContent = t('sidebar.openFolder');
    openBtn.addEventListener('click', () => void triggerOpenFolder());
    const recent = document.createElement('div');
    recent.className = 'sidebar-empty-recent';
    box.append(icon, msg, hint, openBtn, recent);
    void window.editorAPI?.listRecentFolders?.().then((folders) => {
      if (!folders || folders.length === 0) return;
      const title = document.createElement('div');
      title.className = 'sidebar-empty-recent-title';
      title.textContent = t('sidebar.recentLocations');
      recent.appendChild(title);
      for (const dir of folders.slice(0, 5)) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sb-recent-item';
        b.title = dir;
        const name = document.createElement('span');
        name.className = 'sb-recent-name';
        name.innerHTML = iconSvg('folder', 14);
        name.append(` ${baseNameOf(dir)}`);
        b.appendChild(name);
        b.addEventListener('click', () => void openFolderAtRef.current?.(dir));
        recent.appendChild(b);
      }
    });
    return box;
  };
  const openFolderAtRef: { current: ((dir: string) => Promise<void>) | null } = { current: null };

  /** Keeps the main process watching the open folder so outside changes reach the tree. */
  let lastWatchedFolder: string | null = null;
  const syncWatchedFolder = () => {
    if (currentFolderRoot === lastWatchedFolder) return;
    lastWatchedFolder = currentFolderRoot;
    void window.editorAPI?.watchFolder?.(currentFolderRoot);
  };

  const renderFileTree = () => {
    syncWatchedFolder();
    const footerFolder = document.getElementById('sidebar-footer-folder');
    if (footerFolder) {
      footerFolder.textContent = currentFolderRoot ? baseNameOf(currentFolderRoot) : t('sidebar.openFolder');
      footerFolder.title = currentFolderRoot ?? t('sidebar.location');
    }
    document.querySelector('.sidebar-footer')?.classList.toggle('no-folder', !currentFolderRoot);
    if (!fileTreeHostEl) return;
    fileTreeHostEl.innerHTML = '';
    if (!currentFolderRoot) {
      if (sidebarFolderLabel) {
        sidebarFolderLabel.textContent = '';
        sidebarFolderLabel.title = '';
      }
      fileTreeHostEl.appendChild(renderNoFolderState());
      return;
    }
    if (fileViewMode === 'list') {
      const listEl = renderMarkdownPathList(currentFolderRoot);
      if (!listEl) {
        const empty = document.createElement('div');
        empty.className = 'sidebar-empty';
        empty.textContent = t('sidebar.noMarkdownFiles');
        fileTreeHostEl.appendChild(empty);
        return;
      }
      fileTreeHostEl.appendChild(listEl);
      return;
    }
    if (sidebarFolderLabel) {
      sidebarFolderLabel.textContent = baseNameOf(currentFolderRoot);
      sidebarFolderLabel.title = currentFolderRoot;
    }
    if (currentTree.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.textContent = t('sidebar.noMarkdownFiles');
      fileTreeHostEl.appendChild(empty);
      return;
    }
    fileTreeHostEl.appendChild(renderFileTreeNodes(sortFileTree(currentTree, fileSortMode, fileSortOpts), 0));
  };

  const setSidebarTab = (tabName: 'files' | 'outline' | 'search') => {
    document.querySelectorAll<HTMLButtonElement>('.sidebar-tab-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.sidebarTab === tabName);
    });
    document.getElementById('sidebar-pane-files')?.classList.toggle('is-active', tabName === 'files');
    document.getElementById('sidebar-pane-outline')?.classList.toggle('is-active', tabName === 'outline');
    document.getElementById('sidebar-pane-search')?.classList.toggle('is-active', tabName === 'search');
  };

  const applySidebarVisibility = (visible: boolean) => {
    sidebarVisible = visible;
    if (sidebarEl) sidebarEl.style.display = visible ? 'flex' : 'none';
    if (sidebarResizerEl) sidebarResizerEl.style.display = visible ? 'block' : 'none';
    const statusSidebarBtn = document.getElementById('btn-status-sidebar');
    if (statusSidebarBtn) {
      statusSidebarBtn.innerHTML = iconSvg(visible ? 'chevronLeft' : 'chevronRight', 16);
      statusSidebarBtn.title = visible ? t('sidebar.hideTip') : t('sidebar.showTip');
    }
    syncUiState();
  };

  const runSidebarSearch = async () => {
    if (!sidebarSearchResultsEl || !sidebarSearchInput) return;
    const query = sidebarSearchInput.value.trim();
    sidebarSearchResultsEl.innerHTML = '';
    if (!query) return;

    if (currentFolderRoot && window.editorAPI?.searchFolder) {
      const hits: FolderSearchHit[] = await window.editorAPI.searchFolder(
        currentFolderRoot,
        query,
        sidebarSearchCase,
        sidebarSearchRegex
      );
      if (hits.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'sidebar-empty';
        empty.textContent = t('sidebar.noResults');
        sidebarSearchResultsEl.appendChild(empty);
        return;
      }
      for (const hit of hits) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'sidebar-search-hit';
        item.innerHTML = `<div class="hit-file">${escapeHtml(hit.fileName)} : ${hit.line}</div><div class="hit-preview">${escapeHtml(hit.preview)}</div>`;
        item.addEventListener('click', async () => {
          const opened = await window.editorAPI?.readFolderFile(hit.filePath);
          if (opened) {
            openInTab({
              title: baseNameOf(opened.filePath),
              filePath: opened.filePath,
              content: opened.content,
              encoding: opened.encoding
            });
            updateSearchQuery(editor.view, {
              query,
              caseSensitive: sidebarSearchCase,
              regex: sidebarSearchRegex,
              wholeWord: false
            });
          }
        });
        sidebarSearchResultsEl.appendChild(item);
      }
      return;
    }

    // Fallback: search inside current document
    const matches = findMatchesInDoc(editor.view.state.doc, {
      query,
      caseSensitive: sidebarSearchCase,
      regex: sidebarSearchRegex,
      wholeWord: false
    });
    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.textContent = t('sidebar.noResultsInDoc');
      sidebarSearchResultsEl.appendChild(empty);
      return;
    }
    for (const m of matches.slice(0, 80)) {
      const snippet = editor.view.state.doc.textBetween(
        Math.max(0, m.from - 12),
        Math.min(editor.view.state.doc.content.size, m.to + 24),
        ' '
      );
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'sidebar-search-hit';
      item.innerHTML = `<div class="hit-file">${escapeHtml(t('sidebar.currentDoc'))}</div><div class="hit-preview">${escapeHtml(snippet)}</div>`;
      item.addEventListener('click', () => {
        if (isSourceMode) toggleSourceMode();
        editor.scrollToPos(m.from - 1);
      });
      sidebarSearchResultsEl.appendChild(item);
    }
  };

  const openFindPanel = (withReplace: boolean) => {
    if (isSourceMode) toggleSourceMode();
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
    clearSearch(editor.view);
    updateSearchCountBadge();
    editor.view.focus();
  };

  const syncModeBadges = () => {
    document.getElementById('badge-focus')?.classList.toggle('is-active', focusMode);
    document.getElementById('badge-typewriter')?.classList.toggle('is-active', typewriterMode);
    document.getElementById('badge-readonly')?.classList.toggle('is-active', readOnlyMode);
    syncUiState();
  };

  const setTheme = (theme: string) => {
    const normalized = normalizeThemeId(theme);
    document.documentElement.setAttribute('data-theme', normalized);
    if (themeSelectEl) themeSelectEl.value = normalized;
    currentSettings = { ...currentSettings, theme: normalized };
    localStorage.setItem('md_editor_theme_v1', normalized);
    window.dispatchEvent(new Event(THEME_CHANGED_EVENT));
  };

  /** Loads `<userData>/themes/<name>.css` on top of the built-in theme . */
  let appliedCustomTheme = '';
  const applyCustomTheme = async (name: string) => {
    if (name === appliedCustomTheme) return;
    appliedCustomTheme = name;
    let styleEl = document.getElementById('user-theme-css') as HTMLStyleElement | null;
    const css = name && window.editorAPI?.readUserTheme ? await window.editorAPI.readUserTheme(name) : null;
    if (!css) {
      styleEl?.remove();
      document.documentElement.removeAttribute('data-user-theme');
    } else {
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'user-theme-css';
        document.head.appendChild(styleEl);
      }
      styleEl.textContent = css;
      document.documentElement.setAttribute('data-user-theme', name);
    }
    window.dispatchEvent(new Event(THEME_CHANGED_EVENT));
  };

  const applyChromeVisibility = () => {
    const toolbarEl = document.querySelector<HTMLElement>('.app-toolbar');
    const footerEl = document.querySelector<HTMLElement>('.app-footer');
    const tabBarEl = document.getElementById('tab-bar');
    if (toolbarEl) toolbarEl.style.display = currentSettings.showToolbar && !cleanView ? '' : 'none';
    if (footerEl) footerEl.style.display = currentSettings.showStatusBar && !cleanView ? '' : 'none';
    if (tabBarEl) tabBarEl.style.display = currentSettings.showTabBar && !cleanView ? '' : 'none';
    document.body.classList.toggle('is-clean-view', cleanView);
  };

  // Clean view: a floating "show UI" button (faint until hovered) and a short hint on entering.
  const cleanExitBtn = document.createElement('button');
  cleanExitBtn.type = 'button';
  cleanExitBtn.className = 'clean-view-exit';
  cleanExitBtn.textContent = t('cleanView.showUi');
  cleanExitBtn.title = t('cleanView.showUiTip');
  document.body.appendChild(cleanExitBtn);
  const cleanHintEl = document.createElement('div');
  cleanHintEl.className = 'clean-view-hint';
  cleanHintEl.textContent = t('cleanView.hint');
  document.body.appendChild(cleanHintEl);
  let cleanHintTimer: number | null = null;

  const toggleCleanView = (force?: boolean) => {
    const next = force ?? !cleanView;
    if (next === cleanView) return;
    cleanView = next;
    if (cleanView) {
      sidebarBeforeClean = sidebarVisible;
      applySidebarVisibility(false);
      cleanHintEl.classList.add('is-visible');
      if (cleanHintTimer !== null) window.clearTimeout(cleanHintTimer);
      cleanHintTimer = window.setTimeout(() => cleanHintEl.classList.remove('is-visible'), 2600);
    } else {
      cleanHintEl.classList.remove('is-visible');
      applySidebarVisibility(sidebarBeforeClean);
    }
    applyChromeVisibility();
    syncUiState();
  };
  cleanExitBtn.addEventListener('click', () => toggleCleanView(false));

  /** Shows / hides one part of the UI (saved to settings, sidebar per window). */
  const setChromePart = async (part: 'toolbar' | 'tabBar' | 'statusBar' | 'sidebar', visible: boolean) => {
    if (part === 'sidebar') {
      applySidebarVisibility(visible);
      return;
    }
    // Showing a part while everything is hidden leaves clean view first.
    if (visible && cleanView) toggleCleanView(false);
    const key = part === 'toolbar' ? 'showToolbar' : part === 'tabBar' ? 'showTabBar' : 'showStatusBar';
    const saved = await window.editorAPI?.saveSettings?.({ [key]: visible } as Partial<AppSettings>);
    applyAllSettings(saved ?? { ...currentSettings, [key]: visible });
  };

  const getViewState = () => ({
    clean: cleanView,
    toolbar: currentSettings.showToolbar && !cleanView,
    tabBar: currentSettings.showTabBar && !cleanView,
    statusBar: currentSettings.showStatusBar && !cleanView,
    sidebar: sidebarVisible
  });

  const applyAllSettings = (settings: AppSettings) => {
    const prevPreserve = currentSettings.preserveSingleLineBreak;
    currentSettings = mergeAppSettings(settings);
    if (prevPreserve !== currentSettings.preserveSingleLineBreak) {
      queueMicrotask(() => {
        const tab = getActiveTab();
        if (tab.filePath && !tab.dirty) void reloadTabFromDiskRef.current?.(tab);
      });
    }
    setTheme(currentSettings.theme);
    const writeFontMap: Record<AppSettings['fontFamily'], string> = {
      default: '',
      sansSerif: '-apple-system, BlinkMacSystemFont, "Segoe UI", "Malgun Gothic", sans-serif',
      serif: '"Noto Serif KR", Georgia, "Times New Roman", serif',
      monospace: 'var(--pm-monospace)'
    };
    writeEl.style.fontSize = `${currentSettings.fontSize}px`;
    writeEl.style.fontFamily = writeFontMap[currentSettings.fontFamily];
    editor.applySettings(currentSettings);
    void applyCustomTheme(currentSettings.customTheme);
    applyChromeVisibility();
    syncUiState();
  };

  const openGuide = (guideId: HelpGuideId) => {
    if (window.editorAPI?.openHelpGuide) {
      void window.editorAPI.openHelpGuide(guideId);
      return;
    }
    const guide = getHelpGuide(guideId);
    openInTab({
      title: guide.title,
      filePath: null,
      content: guide.content,
      dirty: false,
      isGuide: true
    });
  };

  // Restore theme & user settings (conf.user.json)
  const savedTheme = localStorage.getItem('md_editor_theme_v1');
  if (savedTheme) setTheme(savedTheme);
  if (window.editorAPI?.getSettings) {
    void window.editorAPI.getSettings().then((loaded) => {
      applyAllSettings(loaded);
    });
  } else {
    try {
      const rawLocal = localStorage.getItem('md_editor_settings_v1');
      if (rawLocal) applyAllSettings(JSON.parse(rawLocal) as AppSettings);
    } catch {
      // Ignore invalid local settings
    }
  }

  // Check unsaved draft snapshot. After a language-change reload the open tabs (including their
  // unsaved edits) were already restored from the reload snapshot, so the banner is only shown
  // again when it was still pending (not restored/dismissed) before the reload.
  if (!initialDoc.isGuide && (!reloadSession || reloadSession.pendingDraftBanner)) {
    try {
      const rawDraft = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (rawDraft) {
        const parsed = JSON.parse(rawDraft) as DraftSnapshot;
        if (parsed.tabs && parsed.tabs.length > 0 && draftBannerEl) {
          draftBannerEl.hidden = false;
          document.getElementById('btn-draft-restore')?.addEventListener('click', async () => {
            draftBannerEl.hidden = true;
            for (const d of parsed.tabs) {
              // Re-read the file a draft belongs to: the main process then knows its encoding
              // and what is on disk, so saving the draft keeps both checks working
              let encoding: string | undefined;
              if (d.filePath && window.editorAPI?.readFile) {
                try {
                  const onDisk = await window.editorAPI.readFile(d.filePath);
                  if (!('error' in onDisk)) encoding = onDisk.encoding;
                } catch {
                  // File gone or unreadable: the draft is still restored
                }
              }
              openInTab({
                title: d.title,
                filePath: d.filePath,
                content: d.content,
                encoding,
                dirty: true
              });
            }
          });
          document.getElementById('btn-draft-dismiss')?.addEventListener('click', () => {
            localStorage.removeItem(DRAFT_STORAGE_KEY);
            draftBannerEl.hidden = true;
          });
        }
      }
    } catch {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    }
  }

  // Initial UI sync
  applySidebarVisibility(sidebarVisible);
  syncWindowContext(getActiveTab());
  syncFileViewModeButtons();
  renderTabs();
  updateStats();
  renderOutline();
  renderFileTree();
  syncModeBadges();
  void ensureMathJax();

  // Sidebar tabs & resizer
  document.querySelectorAll<HTMLButtonElement>('.sidebar-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tabName = btn.dataset.sidebarTab as 'files' | 'outline' | 'search';
      if (tabName) setSidebarTab(tabName);
    });
  });

  if (sidebarResizerEl && sidebarEl) {
    sidebarResizerEl.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = sidebarEl.getBoundingClientRect().width;
      const onMove = (mv: MouseEvent) => {
        const next = Math.max(180, Math.min(480, startWidth + (mv.clientX - startX)));
        sidebarEl.style.width = `${next}px`;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  // Sidebar actions
  const triggerOpenFolder = async () => {
    const res = await window.editorAPI?.openFolder();
    if (res) {
      currentFolderRoot = res.rootPath;
      currentTree = res.tree;
      applySidebarVisibility(true);
      setSidebarTab('files');
      renderFileTree();
    }
  };

  document
    .getElementById('btn-sidebar-toggle')
    ?.addEventListener('click', () => applySidebarVisibility(!sidebarVisible));
  btnFileViewList?.addEventListener('click', () => setFileViewMode('list'));
  btnFileViewTree?.addEventListener('click', () => setFileViewMode('tree'));
  document.getElementById('btn-open-folder')?.addEventListener('click', triggerOpenFolder);
  document.getElementById('btn-tree-open-folder')?.addEventListener('click', triggerOpenFolder);
  document.getElementById('btn-tree-refresh')?.addEventListener('click', async () => {
    if (currentFolderRoot && window.editorAPI?.refreshFolder) {
      currentTree = await window.editorAPI.refreshFolder(currentFolderRoot);
      renderFileTree();
    }
  });
  const createFileIn = async (dir: string) => {
    if (!window.editorAPI?.createFolderFile) return;
    const res = await showPromptDialog({
      title: t('dialog.newFile'),
      fields: [{ name: 'name', label: t('dialog.fileName'), value: t('doc.newFileName') }],
      okLabel: t('common.create'),
      required: 'name'
    });
    const name = res?.name.trim();
    if (!name) return;
    const created = await window.editorAPI.createFolderFile(dir, name);
    if ('error' in created) {
      notify(t('dialog.newFile'), created.error);
      return;
    }
    if (currentFolderRoot) currentTree = await window.editorAPI.refreshFolder(currentFolderRoot);
    collapsedDirs.delete(dir);
    renderFileTree();
    openInTab({
      title: baseNameOf(created.filePath),
      filePath: created.filePath,
      content: created.content,
      encoding: created.encoding
    });
  };
  document.getElementById('btn-tree-new-file')?.addEventListener('click', async () => {
    if (!currentFolderRoot || !window.editorAPI?.createFolderFile) {
      openInTab({ title: t('doc.untitled'), filePath: null, content: '' });
      return;
    }
    const res = await showPromptDialog({
      title: t('dialog.newFile'),
      fields: [{ name: 'name', label: t('dialog.fileName'), value: t('doc.newFileName') }],
      okLabel: t('common.create'),
      required: 'name'
    });
    const name = res?.name.trim();
    if (!name) return;
    const created = await window.editorAPI.createFolderFile(currentFolderRoot, name);
    if ('error' in created) {
      notify(t('dialog.newFile'), created.error);
      return;
    }
    currentTree = await window.editorAPI.refreshFolder(currentFolderRoot);
    renderFileTree();
    openInTab({
      title: baseNameOf(created.filePath),
      filePath: created.filePath,
      content: created.content,
      encoding: created.encoding
    });
  });

  // Sidebar search
  const sCaseBtn = document.getElementById('sidebar-search-case');
  const sRegexBtn = document.getElementById('sidebar-search-regex');
  sCaseBtn?.addEventListener('click', () => {
    sidebarSearchCase = !sidebarSearchCase;
    sCaseBtn.classList.toggle('is-active', sidebarSearchCase);
    void runSidebarSearch();
  });
  sRegexBtn?.addEventListener('click', () => {
    sidebarSearchRegex = !sidebarSearchRegex;
    sRegexBtn.classList.toggle('is-active', sidebarSearchRegex);
    void runSidebarSearch();
  });
  sidebarSearchInput?.addEventListener('input', () => void runSidebarSearch());

  // Find / Replace bar events
  const triggerFindUpdate = () => {
    updateSearchQuery(editor.view, {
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
    if (query && searchPluginKey.getState(editor.view.state)?.query !== query) {
      triggerFindUpdate();
      return;
    }
    stepSearchMatch(editor.view, dir);
    updateSearchCountBadge();
  };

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
    replaceCurrentMatch(editor.view, replaceInputEl?.value ?? '');
    updateSearchCountBadge();
  });
  document.getElementById('replace-all-btn')?.addEventListener('click', () => {
    replaceAllMatches(editor.view, replaceInputEl?.value ?? '');
    updateSearchCountBadge();
  });

  // Toolbar buttons
  document.getElementById('btn-new-tab')?.addEventListener('click', () => {
    openInTab({ title: t('doc.untitled'), filePath: null, content: '' });
  });
  document.getElementById('btn-find')?.addEventListener('click', () => openFindPanel(true));

  const closeHelpMenu = () => {
    if (helpDropdownMenu) helpDropdownMenu.hidden = true;
    btnHelpMenu?.setAttribute('aria-expanded', 'false');
  };
  btnHelpMenu?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!helpDropdownMenu) return;
    const nextHidden = !helpDropdownMenu.hidden;
    helpDropdownMenu.hidden = nextHidden;
    btnHelpMenu.setAttribute('aria-expanded', String(!nextHidden));
  });
  document.addEventListener('click', (e) => {
    if (
      helpDropdownMenu &&
      !helpDropdownMenu.hidden &&
      !helpDropdownMenu.contains(e.target as Node) &&
      e.target !== btnHelpMenu
    ) {
      closeHelpMenu();
    }
  });
  helpDropdownMenu?.querySelectorAll<HTMLButtonElement>('[data-guide]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const guideId = btn.dataset.guide;
      closeHelpMenu();
      if (isHelpGuideId(guideId)) openGuide(guideId);
    });
  });
  document.getElementById('btn-help-sample')?.addEventListener('click', () => {
    closeHelpMenu();
    openInTab({ title: t('doc.sample'), filePath: null, content: getSampleDoc() });
  });
  document.getElementById('btn-help-about')?.addEventListener('click', () => {
    closeHelpMenu();
    if (window.editorAPI?.showAbout) {
      void window.editorAPI.showAbout();
    } else {
      window.alert(t('app.about', { version: __APP_VERSION__ }));
    }
  });

  document.getElementById('btn-open')?.addEventListener('click', async () => {
    const res = await window.editorAPI?.openFile();
    if (res) {
      openInTab({
        title: baseNameOf(res.filePath),
        filePath: res.filePath,
        content: res.content,
        encoding: res.encoding
      });
    }
  });
  document.getElementById('btn-save')?.addEventListener('click', () => void saveActiveTab(false));
  document.getElementById('btn-table')?.addEventListener('click', () => {
    if (isSourceMode) toggleSourceMode();
    editor.insertTable(3, 3);
  });
  document.getElementById('btn-code')?.addEventListener('click', () => {
    if (isSourceMode) toggleSourceMode();
    editor.applyFormatCommand('code_block');
  });
  document.getElementById('btn-math')?.addEventListener('click', () => {
    if (isSourceMode) toggleSourceMode();
    editor.applyFormatCommand('math_block');
  });
  document.getElementById('btn-toc')?.addEventListener('click', () => {
    if (isSourceMode) toggleSourceMode();
    editor.applyFormatCommand('toc');
  });

  const insertImageViaDialog = async () => {
    if (isSourceMode) toggleSourceMode();
    const picked = await window.editorAPI?.pickImage();
    if (!picked) return; // Dialog cancelled: insert nothing
    await editor.insertImageFromSource({ src: picked, alt: baseNameOf(picked).replace(/\.[^.]+$/, '') });
  };
  document.getElementById('btn-image')?.addEventListener('click', () => void insertImageViaDialog());
  document.getElementById('btn-link')?.addEventListener('click', () => {
    if (isSourceMode) toggleSourceMode();
    void dispatchAction('insertLinkByUrl');
  });
  // "삽입 ▾": the rest of the insert commands in one dropdown (same menu component as right-click)
  const btnInsertMore = document.getElementById('btn-insert-more');
  let insertMenuWasOpen = false;
  // window-capture runs before the menu's document-capture "outside click" closer
  window.addEventListener(
    'mousedown',
    (e) => {
      if (btnInsertMore?.contains(e.target as Node)) insertMenuWasOpen = isMenuOpen();
    },
    true
  );
  btnInsertMore?.addEventListener('click', () => {
    if (insertMenuWasOpen) return; // second click on the button closes the dropdown
    const r = btnInsertMore.getBoundingClientRect();
    const f = (cmd: string) => () => dispatchFormat(cmd);
    const a = (name: string, arg?: unknown) => () => void dispatchAction(name, arg);
    openMenu(
      [
        item(t('insert.link'), a('insertLinkByUrl'), { shortcut: 'Ctrl+Alt+K' }),
        item(t('insert.webImage'), a('insertImageByUrl'), { shortcut: 'Ctrl+Alt+I' }),
        item(t('insert.localImage'), () => void insertImageViaDialog(), { shortcut: 'Ctrl+Shift+I' }),
        sep(),
        item(t('insert.footnote'), a('insertFootnote')),
        item(t('insert.horizontalRule'), f('horizontal_rule')),
        item(t('insert.inlineMath'), f('inline_math'), { shortcut: 'Ctrl+Shift+E' }),
        item(t('insert.quote'), f('blockquote'), { shortcut: 'Ctrl+Shift+Q' }),
        item(t('insert.taskList'), f('task_list'), { shortcut: 'Ctrl+Shift+X' }),
        submenu(t('insert.callouts'), [
          item(t('insert.calloutNote'), f('callout:NOTE')),
          item(t('insert.calloutTip'), f('callout:TIP')),
          item(t('insert.calloutImportant'), f('callout:IMPORTANT')),
          item(t('insert.calloutWarning'), f('callout:WARNING')),
          item(t('insert.calloutCaution'), f('callout:CAUTION'))
        ]),
        submenu(t('insert.diagrams'), [
          item('mermaid', f('diagram:mermaid')),
          item(t('insert.diagramSequence'), f('diagram:sequence')),
          item(t('insert.diagramFlow'), f('diagram:flow'))
        ]),
        sep(),
        item(t('insert.htmlBlock'), f('html_block')),
        item(t('insert.frontMatter'), f('front_matter')),
        item(t('insert.comment'), a('insertComment'))
      ],
      r.left,
      r.bottom + 4
    );
  });
  btnSourceToggle?.addEventListener('click', toggleSourceMode);

  // Word count popover toggle
  wordCountLabel?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!wordCountPopover) return;
    updateStats();
    wordCountPopover.hidden = !wordCountPopover.hidden;
  });
  document.addEventListener('click', (e) => {
    if (
      wordCountPopover &&
      !wordCountPopover.hidden &&
      !wordCountPopover.contains(e.target as Node) &&
      e.target !== wordCountLabel
    ) {
      wordCountPopover.hidden = true;
    }
  });

  // Quick Open Modal (#quick-open-overlay, Ctrl+P)
  interface QuickOpenCandidate {
    title: string;
    subtitle: string;
    tabId?: string;
    filePath?: string;
  }
  let quickOpenCandidates: QuickOpenCandidate[] = [];
  let quickOpenFiltered: QuickOpenCandidate[] = [];
  let quickOpenIdx = 0;

  const renderQuickOpenList = () => {
    if (!quickOpenList) return;
    quickOpenList.innerHTML = '';
    if (quickOpenFiltered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.textContent = t('quickOpen.noMatch');
      quickOpenList.appendChild(empty);
      return;
    }
    quickOpenFiltered.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `quick-open-item ${idx === quickOpenIdx ? 'is-active' : ''}`;
      btn.innerHTML = `<span>${escapeHtml(item.title)}</span><span class="quick-open-sub">${escapeHtml(shortenPathStart(item.subtitle))}</span>`;
      if (item.subtitle) btn.title = item.subtitle;
      btn.addEventListener('click', () => void activateQuickOpenItem(item));
      quickOpenList.appendChild(btn);
    });
  };

  const activateQuickOpenItem = async (item: QuickOpenCandidate) => {
    if (quickOpenBackdrop) quickOpenBackdrop.hidden = true;
    if (item.tabId) {
      switchToTab(item.tabId);
      return;
    }
    if (item.filePath && window.editorAPI?.readFolderFile) {
      const opened = await window.editorAPI.readFolderFile(item.filePath);
      if (opened) {
        openInTab({
          title: baseNameOf(opened.filePath),
          filePath: opened.filePath,
          content: opened.content,
          encoding: opened.encoding
        });
      }
    }
  };

  const openQuickOpenModal = async () => {
    if (!quickOpenBackdrop || !quickOpenInput) return;
    const seenPaths = new Set<string>();
    const candidates: QuickOpenCandidate[] = [];

    for (const tab of tabs) {
      if (tab.filePath) seenPaths.add(tab.filePath);
      candidates.push({
        title: tab.title,
        subtitle: tab.filePath ?? t('quickOpen.openTab'),
        tabId: tab.id
      });
    }
    for (const p of recentFilePaths) {
      if (!seenPaths.has(p)) {
        seenPaths.add(p);
        candidates.push({ title: baseNameOf(p), subtitle: p, filePath: p });
      }
    }
    if (currentFolderRoot && window.editorAPI?.listFolderFiles) {
      const folderFiles = await window.editorAPI.listFolderFiles(currentFolderRoot);
      for (const p of folderFiles) {
        if (!seenPaths.has(p)) {
          seenPaths.add(p);
          candidates.push({ title: baseNameOf(p), subtitle: p, filePath: p });
        }
      }
    }

    quickOpenCandidates = candidates;
    quickOpenFiltered = candidates;
    quickOpenIdx = 0;
    quickOpenInput.value = '';
    quickOpenBackdrop.hidden = false;
    renderQuickOpenList();
    quickOpenInput.focus();
  };

  quickOpenInput?.addEventListener('input', () => {
    const q = quickOpenInput.value.trim().toLowerCase();
    quickOpenFiltered = !q
      ? quickOpenCandidates
      : quickOpenCandidates.filter((c) => c.title.toLowerCase().includes(q) || c.subtitle.toLowerCase().includes(q));
    quickOpenIdx = 0;
    renderQuickOpenList();
  });

  quickOpenInput?.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      quickOpenIdx = Math.min(quickOpenFiltered.length - 1, quickOpenIdx + 1);
      renderQuickOpenList();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      quickOpenIdx = Math.max(0, quickOpenIdx - 1);
      renderQuickOpenList();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = quickOpenFiltered[quickOpenIdx];
      if (target) void activateQuickOpenItem(target);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (quickOpenBackdrop) quickOpenBackdrop.hidden = true;
      editor.view.focus();
    }
  });

  quickOpenBackdrop?.addEventListener('mousedown', (e) => {
    if (e.target === quickOpenBackdrop) {
      quickOpenBackdrop.hidden = true;
    }
  });
  document.getElementById('btn-quick-open')?.addEventListener('click', () => void openQuickOpenModal());

  // Late-bound so settings (declared earlier) can trigger a reload defined further below
  const reloadTabFromDiskRef: { current: ((tab: EditorTab) => Promise<void>) | null } = { current: null };

  // User-customizable shortcuts (Settings → 단축키) + key guard for remapped editor keys
  const shortcutController = createShortcutController(window.editorAPI);
  void shortcutController.refresh();

  /** Lists the dictionaries this platform offers under the spellcheck language field. */
  const fillSpellLanguageHint = async () => {
    const hint = document.getElementById('spell-languages-hint');
    const options = document.getElementById('spell-language-options');
    const field = document.getElementById('set-spell-languages') as HTMLInputElement | null;
    const info = await window.editorAPI?.getSpellcheckLanguages?.().catch(() => null);
    if (!info || !hint || !options) return;
    if (info.osManaged) {
      hint.textContent = t('settings.spellLanguagesOs');
      if (field) field.disabled = true;
      return;
    }
    options.replaceChildren(
      ...info.available.map((code) => {
        const opt = document.createElement('option');
        opt.value = code;
        return opt;
      })
    );
    hint.textContent = info.available.length
      ? t('settings.spellLanguagesHint', { list: info.available.join(', ') })
      : '';
  };

  // Settings GUI Modal
  const openSettingsModal = async () => {
    if (!settingsModal) return;
    if (window.editorAPI?.getSettings) {
      currentSettings = await window.editorAPI.getSettings();
    }
    const setVal = (id: string, val: string) => {
      const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
      if (el) el.value = val;
    };
    const setChecked = (id: string, checked: boolean) => {
      const el = document.getElementById(id) as HTMLInputElement | null;
      if (el) el.checked = checked;
    };
    setVal('set-language', currentSettings.language ?? 'auto');
    setVal('set-theme', currentSettings.theme);
    setVal('set-font-family', currentSettings.fontFamily);
    setVal('set-font-size', String(currentSettings.fontSize));
    setChecked('set-final-newline', currentSettings.insertFinalNewline);
    setChecked('set-spellcheck', currentSettings.spellcheckEnabled);
    setVal('set-spell-languages', currentSettings.spellcheckLanguages.join(', '));
    void fillSpellLanguageHint();
    setChecked('set-smart-quotes', currentSettings.smartQuotes);
    setChecked('set-smart-dashes', currentSettings.smartDashes);
    setVal('set-image-action', currentSettings.imageInsertAction);
    setVal('set-image-folder', currentSettings.imageCopyFolder);
    setChecked('set-image-relative', currentSettings.imageUseRelativePath);
    setVal('set-image-upload-cmd', currentSettings.imageUploadCommand);
    setChecked('set-diagrams', currentSettings.enableDiagrams);
    setChecked('set-inline-html', currentSettings.enableInlineHtml);
    setChecked('set-math-autonum', currentSettings.autoNumberMath);
    setVal('set-code-linenums', currentSettings.codeLineNumbers);
    setVal('set-pandoc-path', currentSettings.pandocPath);
    setChecked('set-auto-save', currentSettings.autoSave);
    setVal('set-line-ending', currentSettings.defaultLineEnding);
    setVal('set-pdf-page-size', currentSettings.pdfPageSize);
    const trEl = document.getElementById('set-text-replacements') as HTMLTextAreaElement | null;
    if (trEl) trEl.value = currentSettings.textReplacements.map((r) => `${r.from} => ${r.to}`).join('\n');
    const kbEl = document.getElementById('set-keybinding-json') as HTMLTextAreaElement | null;
    if (kbEl) kbEl.value = JSON.stringify(currentSettings.keyBinding ?? {}, null, 2);
    void shortcutController.load(currentSettings.keyBinding ?? {});
    settingsModal.hidden = false;
  };

  document.querySelectorAll<HTMLButtonElement>('.settings-nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pane = btn.dataset.settingsPane;
      document.querySelectorAll('.settings-nav-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      document
        .querySelectorAll<HTMLElement>('.settings-pane')
        .forEach((p) => p.classList.toggle('is-active', p.dataset.settingsPane === pane));
    });
  });

  document.getElementById('btn-settings')?.addEventListener('click', () => void openSettingsModal());
  document.getElementById('settings-close-btn')?.addEventListener('click', () => {
    if (settingsModal) settingsModal.hidden = true;
  });
  document.getElementById('settings-cancel-btn')?.addEventListener('click', () => {
    if (settingsModal) settingsModal.hidden = true;
  });
  document.getElementById('btn-check-pandoc')?.addEventListener('click', async () => {
    const label = document.getElementById('pandoc-status-label');
    if (!window.editorAPI?.checkPandoc) {
      if (label) label.textContent = t('settings.pandocDesktopOnly');
      return;
    }
    const res = await window.editorAPI.checkPandoc();
    if (label) {
      label.textContent = res.available
        ? t('settings.pandocConnected', { version: res.version ?? '' })
        : t('settings.pandocNotFound');
    }
  });
  document.getElementById('btn-open-conf-file')?.addEventListener('click', () => {
    void window.editorAPI?.openSettingsFile();
  });
  document.getElementById('settings-save-btn')?.addEventListener('click', async () => {
    const getVal = (id: string) =>
      (document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null)?.value ?? '';
    const getChecked = (id: string) => Boolean((document.getElementById(id) as HTMLInputElement | null)?.checked);

    let keyBinding = currentSettings.keyBinding;
    const kbRaw = (document.getElementById('set-keybinding-json') as HTMLTextAreaElement | null)?.value ?? '{}';
    try {
      const parsed = JSON.parse(kbRaw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        keyBinding = parsed as Record<string, string>;
      }
    } catch {
      window.alert(t('settings.invalidKeyJson'));
      return;
    }

    const pickedTheme = getVal('set-theme');
    const pickedLanguage = getVal('set-language');
    const language: LanguageSetting = pickedLanguage === 'ko' || pickedLanguage === 'en' ? pickedLanguage : 'auto';
    const previousLanguage = currentSettings.language ?? 'auto';
    const nextPayload: Partial<AppSettings> = {
      language,
      theme: normalizeThemeId(pickedTheme),
      ...(pickedTheme !== currentSettings.theme ? { customTheme: '' } : {}),
      fontFamily: getVal('set-font-family') as AppSettings['fontFamily'],
      fontSize: Number(getVal('set-font-size')) || 16,
      insertFinalNewline: getChecked('set-final-newline'),
      spellcheckEnabled: getChecked('set-spellcheck'),
      spellcheckLanguages: normalizeSpellcheckLanguages(getVal('set-spell-languages')),
      smartQuotes: getChecked('set-smart-quotes'),
      smartDashes: getChecked('set-smart-dashes'),
      imageInsertAction: getVal('set-image-action') as AppSettings['imageInsertAction'],
      imageCopyFolder: getVal('set-image-folder') || 'assets',
      imageUseRelativePath: getChecked('set-image-relative'),
      imageUploadCommand: getVal('set-image-upload-cmd'),
      enableDiagrams: getChecked('set-diagrams'),
      enableInlineHtml: getChecked('set-inline-html'),
      autoNumberMath: getChecked('set-math-autonum'),
      codeLineNumbers: (getVal('set-code-linenums') || 'code') as AppSettings['codeLineNumbers'],
      pandocPath: getVal('set-pandoc-path'),
      autoSave: getChecked('set-auto-save'),
      defaultLineEnding: getVal('set-line-ending') === 'crlf' ? 'crlf' : 'lf',
      pdfPageSize: (getVal('set-pdf-page-size') || 'A4') as AppSettings['pdfPageSize'],
      textReplacements: parseTextReplacements(
        (document.getElementById('set-text-replacements') as HTMLTextAreaElement | null)?.value ?? ''
      ),
      keyBinding
    };

    if (window.editorAPI?.saveSettings) {
      const saved = await window.editorAPI.saveSettings(nextPayload);
      applyAllSettings(saved);
      void shortcutController.refresh();
    } else {
      const merged = mergeAppSettings({ ...currentSettings, ...nextPayload });
      localStorage.setItem('md_editor_settings_v1', JSON.stringify(merged));
      applyAllSettings(merged);
    }
    if (settingsModal) settingsModal.hidden = true;
    if (language !== previousLanguage) {
      // Electron: the main process broadcasts `locale:changed` to every window (handled below).
      // Browser / older preload without that event: reload this window ourselves.
      if (typeof window.editorAPI?.onLocaleChanged !== 'function') {
        void reloadForLocale(resolveLocale(language, systemLanguages()));
      }
    }
  });

  // Mode badges & theme switcher
  document.getElementById('badge-focus')?.addEventListener('click', () => {
    focusMode = !focusMode;
    editor.setFocusMode(focusMode);
    syncModeBadges();
  });
  document.getElementById('badge-typewriter')?.addEventListener('click', () => {
    typewriterMode = !typewriterMode;
    editor.setTypewriterMode(typewriterMode);
    syncModeBadges();
  });
  document.getElementById('badge-readonly')?.addEventListener('click', () => {
    readOnlyMode = !readOnlyMode;
    editor.setReadOnly(readOnlyMode);
    syncModeBadges();
  });
  themeSelectEl?.addEventListener('change', () => {
    setTheme(themeSelectEl.value);
    void applyCustomTheme('');
    currentSettings = { ...currentSettings, customTheme: '' };
    void window.editorAPI?.saveSettings({ theme: normalizeThemeId(themeSelectEl.value), customTheme: '' });
  });

  // Global keyboard shortcuts (browser fallback + Esc)
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === '/') {
      e.preventDefault();
      toggleSourceMode();
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      void openQuickOpenModal();
    } else if ((e.ctrlKey || e.metaKey) && e.key === ',') {
      e.preventDefault();
      void openSettingsModal();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openFindPanel(false);
    } else if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && e.code === 'KeyH') {
      // Clean view. Handled here because the Ctrl+H branch below would otherwise swallow it
      // (a prevented key never reaches the menu accelerator).
      e.preventDefault();
      toggleCleanView();
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'h') {
      e.preventDefault();
      openFindPanel(true);
    } else if (e.key === 'F8') {
      e.preventDefault();
      focusMode = !focusMode;
      editor.setFocusMode(focusMode);
      syncModeBadges();
    } else if (e.key === 'F9') {
      e.preventDefault();
      typewriterMode = !typewriterMode;
      editor.setTypewriterMode(typewriterMode);
      syncModeBadges();
    } else if (e.key === 'F1' && !window.editorAPI?.openHelpGuide) {
      e.preventDefault();
      openGuide('quick-start');
    } else if (e.key === 'Escape') {
      closeHelpMenu();
      if (wordCountPopover) wordCountPopover.hidden = true;
      if (quickOpenBackdrop && !quickOpenBackdrop.hidden) quickOpenBackdrop.hidden = true;
      if (settingsModal && !settingsModal.hidden) settingsModal.hidden = true;
    }
  });

  // Electron IPC Menu bindings
  window.editorAPI?.onMenuNew(() => {
    void window.editorAPI?.newWindow();
  });
  window.editorAPI?.onMenuNewTab(() => {
    openInTab({ title: t('doc.untitled'), filePath: null, content: '' });
  });
  window.editorAPI?.onMenuCloseTab(() => closeTab(activeTabId));
  window.editorAPI?.onMenuOpened((file) => {
    openInTab({
      title: baseNameOf(file.filePath),
      filePath: file.filePath,
      content: file.content,
      encoding: file.encoding
    });
  });
  window.editorAPI?.onMenuFolderOpened((folder) => {
    currentFolderRoot = folder.rootPath;
    currentTree = folder.tree;
    applySidebarVisibility(true);
    setSidebarTab('files');
    renderFileTree();
  });
  window.editorAPI?.onMenuRequestSave((saveAs) => void saveActiveTab(saveAs));
  window.editorAPI?.onMenuToggleSource(() => toggleSourceMode());
  const dispatchFormat = (command: string) => {
    if (isSourceMode) toggleSourceMode();
    editor.applyFormatCommand(command);
  };
  window.editorAPI?.onMenuFormat(dispatchFormat);
  window.editorAPI?.onMenuFind((replaceMode) => openFindPanel(replaceMode));
  window.editorAPI?.onMenuInsertImage(() => void insertImageViaDialog());
  window.editorAPI?.onMenuSetTheme((theme) => {
    setTheme(theme);
    void applyCustomTheme('');
    currentSettings = { ...currentSettings, customTheme: '' };
    void window.editorAPI?.saveSettings({ theme: normalizeThemeId(theme), customTheme: '' });
  });
  window.editorAPI?.onMenuQuickOpen(() => void openQuickOpenModal());
  window.editorAPI?.onMenuOpenSettings(() => void openSettingsModal());
  window.editorAPI?.onMenuSettingsUpdated((nextSettings) => {
    applyAllSettings(nextSettings);
    void shortcutController.refresh();
  });
  const dispatchView = (action: string) => {
    if (action === 'toggleCleanView') {
      toggleCleanView();
    } else if (action === 'toggleSidebar') {
      applySidebarVisibility(!sidebarVisible);
    } else if (action === 'sidebar:files') {
      applySidebarVisibility(true);
      setSidebarTab('files');
    } else if (action === 'sidebar:files:list') {
      applySidebarVisibility(true);
      setSidebarTab('files');
      setFileViewMode('list');
    } else if (action === 'sidebar:files:tree') {
      applySidebarVisibility(true);
      setSidebarTab('files');
      setFileViewMode('tree');
    } else if (action === 'sidebar:outline') {
      applySidebarVisibility(true);
      setSidebarTab('outline');
    } else if (action === 'sidebar:search') {
      applySidebarVisibility(true);
      setSidebarTab('search');
      sidebarSearchInput?.focus();
    } else if (action === 'toggleFocus') {
      focusMode = !focusMode;
      editor.setFocusMode(focusMode);
      syncModeBadges();
    } else if (action === 'toggleTypewriter') {
      typewriterMode = !typewriterMode;
      editor.setTypewriterMode(typewriterMode);
      syncModeBadges();
    } else if (action === 'toggleReadOnly') {
      readOnlyMode = !readOnlyMode;
      editor.setReadOnly(readOnlyMode);
      syncModeBadges();
    }
  };
  window.editorAPI?.onMenuViewAction(dispatchView);
  window.editorAPI?.onMenuExport(async (kind) => {
    if (isSourceMode) toggleSourceMode();
    const tab = getActiveTab();
    lastExportKind = kind;
    if (kind === 'html') {
      await window.editorAPI?.exportHtml(tab.title, buildExportHtml(writeEl, tab.title));
    } else if (kind === 'pdf') {
      await window.editorAPI?.exportPdf(tab.title);
    } else {
      await window.editorAPI?.exportPandoc(tab.title, getCurrentMarkdown(), kind as PandocExportFormat);
    }
  });

  // ---------------------------------------------------------------------------
  // Extended menu actions (File / Edit / Paragraph / Format / View / Themes)
  // ---------------------------------------------------------------------------

  const copyText = async (text: string | null | undefined) => {
    if (!text) return;
    if (window.editorAPI?.writeClipboard) {
      await window.editorAPI.writeClipboard(text);
    } else {
      await navigator.clipboard?.writeText(text).catch(() => undefined);
    }
  };

  const notify = (title: string, message: string, detail?: string) => {
    if (window.editorAPI?.showMessage) {
      void window.editorAPI.showMessage({ title, message, detail });
    } else {
      window.alert(`${message}${detail ? `\n\n${detail}` : ''}`);
    }
  };

  const ensureRenderedView = () => {
    if (isSourceMode) toggleSourceMode();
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
    if (tab.id === activeTabId) {
      ensureRenderedView();
      editor.setMarkdown(tab.content);
      captureCleanBaseline(tab);
      syncWindowContext(tab);
      updateStats();
      renderOutline();
    }
    renderTabs();
    scheduleDraftPersist();
  };

  reloadTabFromDiskRef.current = (tab) => reloadTabFromDisk(tab);

  // External change banner ("file changed on disk")
  const changeBannerEl = document.getElementById('file-change-banner');
  const changeBannerText = document.getElementById('file-change-text');
  let changeBannerPath: string | null = null;
  const hideChangeBanner = () => {
    if (changeBannerEl) changeBannerEl.hidden = true;
    changeBannerPath = null;
  };
  document.getElementById('btn-file-change-reload')?.addEventListener('click', () => {
    const tab = tabs.find((t) => t.filePath === changeBannerPath);
    hideChangeBanner();
    if (tab) void reloadTabFromDisk(tab);
  });
  document.getElementById('btn-file-change-keep')?.addEventListener('click', hideChangeBanner);

  window.editorAPI?.onFileChangedOnDisk?.(({ filePath, deleted }) => {
    const tab = tabs.find((t) => t.filePath === filePath);
    if (!tab) return;
    if (!deleted && !tab.dirty) {
      // Unmodified documents silently follow the file on disk
      void reloadTabFromDisk(tab);
      return;
    }
    changeBannerPath = filePath;
    if (changeBannerText) {
      changeBannerText.textContent = deleted
        ? t('fileChange.deletedNamed', { title: tab.title })
        : t('fileChange.changedNamed', { title: tab.title });
    }
    document.getElementById('btn-file-change-reload')?.toggleAttribute('hidden', deleted);
    if (changeBannerEl) changeBannerEl.hidden = false;
  });

  // Unsaved-changes guard when the window closes or the app quits
  window.editorAPI?.onQueryClose?.(async () => {
    if (isSourceMode) getActiveTab().content = getCurrentMarkdown();
    const dirtyTabs = tabs.filter((t) => t.dirty && !t.isGuide);
    if (dirtyTabs.length === 0) {
      void window.editorAPI?.confirmClose();
      return;
    }
    const choice = await window.editorAPI!.askUnsaved(dirtyTabs.map((t) => t.title));
    if (choice === 'cancel') {
      void window.editorAPI?.cancelClose();
      return;
    }
    if (choice === 'save') {
      for (const tab of dirtyTabs) {
        if (tab.id !== activeTabId) switchToTab(tab.id);
        const ok = await saveTab(tab, false);
        if (!ok) {
          void window.editorAPI?.cancelClose();
          return;
        }
      }
    }
    localStorage.removeItem(DRAFT_STORAGE_KEY);
    void window.editorAPI?.confirmClose();
  });

  // ---- UI language change: reload the window without losing any open tab or unsaved edit ----
  let reloadingForLocale = false;
  const reloadForLocale = async (nextLocale?: Locale) => {
    if (reloadingForLocale) return;
    let target = nextLocale;
    if (!target) {
      let setting: LanguageSetting = currentSettings.language ?? 'auto';
      try {
        if (window.editorAPI?.getSettings) setting = (await window.editorAPI.getSettings()).language ?? setting;
      } catch {
        // keep the last known setting
      }
      target = resolveLocale(setting, systemLanguages());
    }
    if (target === getLocale()) return;

    getActiveTab().content = getCurrentMarkdown();
    const draftBannerPending = Boolean(draftBannerEl && !draftBannerEl.hidden);
    // Help windows only hold guides; anything the user typed into another tab there is not
    // covered by draft recovery, so ask for a restart instead of reloading in that case.
    const hasUserWork = tabs.some((tab) => !tab.isGuide && tab.dirty);
    if (initialDoc.isGuide && hasUserWork) {
      notify(t('settings.language'), t('settings.languageRestart'));
      return;
    }
    if (!initialDoc.isGuide) {
      // Keep every real document; a clean untitled tab holds nothing worth carrying over
      const kept = tabs.filter((tab) => !tab.isGuide && (tab.dirty || tab.filePath));
      const activeTab = getActiveTab();
      const snapshot: ReloadSessionSnapshot = {
        savedAt: Date.now(),
        activeIndex: Math.max(0, kept.indexOf(activeTab)),
        folderRoot: currentFolderRoot,
        pendingDraftBanner: draftBannerPending,
        tabs: kept.map((tab) => ({
          title: tab.title,
          filePath: tab.filePath,
          content: tab.content,
          dirty: tab.dirty,
          lineEnding: tab.lineEnding,
          encoding: tab.encoding
        }))
      };
      try {
        const json = JSON.stringify(snapshot);
        sessionStorage.setItem(RELOAD_SESSION_KEY, json);
        if (sessionStorage.getItem(RELOAD_SESSION_KEY) !== json) throw new Error('session storage unavailable');
      } catch {
        // Cannot carry the tabs over safely: apply the language on the next start instead
        notify(t('settings.language'), t('settings.languageRestart'));
        return;
      }
      // Also flush the crash-recovery drafts now (scheduleDraftPersist is debounced), unless an
      // older draft set is still waiting in the banner — overwriting it would lose those drafts.
      if (!draftBannerPending) {
        if (draftSaveTimer !== null) window.clearTimeout(draftSaveTimer);
        draftSaveTimer = null;
        try {
          const unsaved = tabs
            .filter((tab) => tab.dirty && !tab.isGuide)
            .map((tab) => ({ title: tab.title, filePath: tab.filePath, content: tab.content }));
          if (unsaved.length > 0) {
            localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ savedAt: Date.now(), tabs: unsaved }));
          }
        } catch {
          // The session snapshot above already holds the same content
        }
      }
    }
    reloadingForLocale = true;
    // `?lang=` wins in initLocale, so point it at the new language before reloading
    const url = new URL(window.location.href);
    url.searchParams.set('lang', target);
    window.location.replace(url.toString());
  };
  window.editorAPI?.onLocaleChanged?.((locale) => void reloadForLocale(isLocale(locale) ? locale : undefined));

  // Dropping Markdown files anywhere on the window opens them in tabs. (Image files dropped on
  // the document are inserted by the editor's own drop handler.)
  const droppedDocumentPaths = (event: DragEvent): string[] => {
    const getPath = window.editorAPI?.getPathForFile;
    if (!getPath) return [];
    return Array.from(event.dataTransfer?.files ?? [])
      .map((file) => getPath(file))
      .filter((filePath) => filePath && isDocumentFile(filePath));
  };
  window.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  });
  window.addEventListener(
    'drop',
    (event) => {
      const paths = droppedDocumentPaths(event);
      if (paths.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      void (async () => {
        for (const filePath of paths) {
          const res = await window.editorAPI?.readFile?.(filePath);
          if (!res) continue;
          if ('error' in res) {
            notify(t('dialog.reloadFailed'), t('dialog.cannotReadFile', { path: filePath }), res.error);
            continue;
          }
          openInTab({ title: baseNameOf(filePath), filePath, content: res.content, encoding: res.encoding });
        }
      })();
    },
    true
  );

  const runEditorAction = (action: EditorAction, arg?: unknown): string | null => {
    ensureRenderedView();
    return editor.runAction(action, arg);
  };

  const showProperties = async () => {
    const tab = getActiveTab();
    const stats = editor.getStats();
    const lines = [
      t('props.words', { n: stats.words }),
      t('props.chars', { chars: stats.chars, noSpace: stats.charsNoSpace }),
      t('props.lines', { n: stats.lines }),
      t('props.readingTime', { time: formatReadingTime(stats.minutes, stats.seconds) }),
      t('props.lineEnding', { value: tab.lineEnding === 'crlf' ? 'Windows (CRLF)' : 'Unix (LF)' }),
      t('props.encoding', { encoding: (tab.encoding ?? 'utf-8').toUpperCase() })
    ];
    if (tab.filePath) {
      const st = await window.editorAPI?.statFile?.(tab.filePath);
      lines.unshift(t('props.path', { path: tab.filePath }));
      if (st) {
        const locale = getLocale();
        lines.push(t('props.size', { size: st.size.toLocaleString(locale) }));
        lines.push(t('props.created', { date: new Date(st.created).toLocaleString(locale) }));
        lines.push(t('props.modified', { date: new Date(st.modified).toLocaleString(locale) }));
      }
    }
    notify(t('props.title'), tab.title, lines.join('\n'));
  };

  const openSettingsPane = async (pane: string) => {
    await openSettingsModal();
    document.querySelector<HTMLButtonElement>(`.settings-nav-btn[data-settings-pane="${pane}"]`)?.click();
  };

  // ---- Outline popover (보기 → 개요 팝오버 토글): floating heading list over the editor ----
  let outlinePopover: HTMLElement | null = null;
  const renderOutlinePopover = () => {
    if (!outlinePopover) return;
    const list = outlinePopover.querySelector('.outline-pop-list');
    if (!list) return;
    list.innerHTML = '';
    const headings = editor.getHeadings();
    if (headings.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.textContent = t('sidebar.noHeadings');
      list.appendChild(empty);
      return;
    }
    const minLevel = Math.min(...headings.map((h) => h.level));
    const cur = editor.view.state.selection.from;
    let activePos = -1;
    for (const h of headings) if (h.pos <= cur) activePos = h.pos;
    for (const h of headings) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `outline-item${h.pos === activePos ? ' is-active' : ''}`;
      btn.style.paddingLeft = `${10 + (h.level - minLevel) * 14}px`;
      btn.textContent = h.text;
      btn.title = h.text;
      btn.addEventListener('click', () => {
        if (isSourceMode) toggleSourceMode();
        editor.scrollToPos(h.pos);
      });
      list.appendChild(btn);
    }
  };
  const closeOutlinePopover = () => {
    outlinePopover?.remove();
    outlinePopover = null;
  };
  const toggleOutlinePopover = () => {
    if (outlinePopover) {
      closeOutlinePopover();
      return;
    }
    outlinePopover = document.createElement('div');
    outlinePopover.className = 'outline-popover';
    const head = document.createElement('div');
    head.className = 'outline-pop-head';
    head.textContent = t('sidebar.outline');
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'sb-pop-close';
    close.textContent = '✕';
    close.title = t('common.closeEsc');
    close.addEventListener('click', closeOutlinePopover);
    head.appendChild(close);
    const list = document.createElement('div');
    list.className = 'outline-pop-list';
    outlinePopover.append(head, list);
    (document.querySelector('.editor-pane') ?? document.body).appendChild(outlinePopover);
    renderOutlinePopover();
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && outlinePopover) closeOutlinePopover();
  });
  const outlineRefreshTimer = { id: 0 };
  editor.view.dom.addEventListener('keyup', () => {
    if (!outlinePopover) return;
    window.clearTimeout(outlineRefreshTimer.id);
    outlineRefreshTimer.id = window.setTimeout(renderOutlinePopover, 250);
  });
  editor.view.dom.addEventListener('mouseup', () => {
    if (outlinePopover) renderOutlinePopover();
  });

  /** Writes HTML + plain text so Word/Outlook paste formatted content and plain editors get text. */
  const writeRichClipboard = async (html: string, text: string) => {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' })
        })
      ]);
    } catch {
      await copyText(text);
      notify(t('notify.copy'), t('notify.richCopyFallback'));
    }
  };

  const dispatchAction = async (action: string, arg?: unknown) => {
    const tab = getActiveTab();
    switch (action) {
      case 'undo':
      case 'redo': {
        // A focused CodeMirror (block source panel, code block, math editor) undoes its own edits.
        const focusedCmEl = document.activeElement?.closest('.cm-editor');
        const focusedCm = focusedCmEl instanceof HTMLElement ? CMView.findFromDOM(focusedCmEl) : null;
        const cmTarget = focusedCm ?? (isSourceMode ? sourceCm : null);
        if (cmTarget) {
          (action === 'undo' ? cmUndo : cmRedo)(cmTarget);
        } else {
          editor.runAction(action);
        }
        break;
      }
      case 'editBlockSource':
      case 'editMarkSource':
        runEditorAction(action, arg);
        break;
      case 'select':
      case 'delete':
      case 'jump':
      case 'task':
      case 'listIndent':
      case 'insertParagraph':
      case 'insertFootnote':
      case 'insertComment':
        runEditorAction(action, arg);
        break;
      case 'copyCodeContent':
      case 'copyTable': {
        const text = runEditorAction(action);
        if (text) await copyText(text);
        else notify(t('notify.copy'), action === 'copyTable' ? t('notify.notInTable') : t('notify.notInCodeBlock'));
        break;
      }
      case 'copyAsMarkdown':
        await copyText(isSourceMode ? sourceSelectionText() : editor.getSelectionMarkdown() || getCurrentMarkdown());
        break;
      case 'copyAsPlain':
        await copyText(isSourceMode ? sourceSelectionText() : editor.getSelectionText() || writeEl.innerText);
        break;
      case 'copyAsHtml': {
        ensureRenderedView();
        const sel = window.getSelection();
        let html: string;
        if (sel && sel.rangeCount > 0 && !sel.isCollapsed && writeEl.contains(sel.anchorNode)) {
          const holder = document.createElement('div');
          holder.appendChild(sel.getRangeAt(0).cloneContents());
          html = cleanExportFragment(holder).innerHTML;
        } else {
          html = cleanExportFragment(writeEl.cloneNode(true) as HTMLElement).innerHTML;
        }
        await copyText(html);
        break;
      }
      case 'pastePlain': {
        const text = window.editorAPI?.readClipboardText
          ? await window.editorAPI.readClipboardText()
          : await navigator.clipboard.readText();
        if (isSourceMode && sourceCm) {
          sourceCm.dispatch(sourceCm.state.replaceSelection(text));
        } else {
          editor.insertPlainText(text);
        }
        break;
      }
      case 'findStep':
        ensureRenderedView();
        if (searchPanelEl?.hidden) openFindPanel(false);
        stepSearchMatch(editor.view, Number(arg) < 0 ? -1 : 1);
        updateSearchCountBadge();
        break;
      case 'reopenClosed': {
        const rec = closedTabs.pop();
        if (!rec) break;
        if (rec.filePath && window.editorAPI?.readFile) {
          const res = await window.editorAPI.readFile(rec.filePath);
          if (!('error' in res)) {
            openInTab({
              title: baseNameOf(rec.filePath),
              filePath: rec.filePath,
              content: res.content,
              encoding: res.encoding
            });
            break;
          }
        }
        openInTab({ title: rec.title, filePath: null, content: rec.content, dirty: true });
        break;
      }
      case 'saveAll': {
        const startId = activeTabId;
        for (const t of [...tabs]) {
          if (!t.dirty || t.isGuide) continue;
          if (!t.filePath && t.id !== activeTabId) switchToTab(t.id);
          if (!(await saveTab(t, false))) break;
        }
        if (tabs.some((t) => t.id === startId)) switchToTab(startId);
        break;
      }
      case 'reloadFromDisk': {
        if (!tab.filePath) break;
        if (tab.dirty && !window.confirm(t('dialog.reloadDiscard', { title: tab.title }))) break;
        await reloadTabFromDisk(tab, typeof arg === 'string' ? arg : null);
        break;
      }
      case 'duplicate': {
        const md = getCurrentMarkdown();
        const stem = tab.title.replace(/\.[^.]+$/, '');
        openInTab({ title: t('doc.copyName', { stem }), filePath: null, content: md, dirty: true });
        break;
      }
      case 'rename': {
        if (!tab.filePath || !window.editorAPI?.renameFile) break;
        const answer = await showPromptDialog({
          title: t('dialog.rename'),
          fields: [{ name: 'name', label: t('dialog.newFileName'), value: tab.title }],
          okLabel: t('dialog.renameOk'),
          required: 'name'
        });
        const name = answer?.name.trim();
        if (!name || name === tab.title) break;
        const res = await window.editorAPI.renameFile(tab.filePath, name);
        if (res.error || !res.filePath) {
          notify(t('dialog.renameFailed'), res.error ?? t('common.unknownError'));
          break;
        }
        tab.filePath = res.filePath;
        tab.title = baseNameOf(res.filePath);
        syncWindowContext(tab);
        renderTabs();
        if (currentFolderRoot) {
          currentTree = await window.editorAPI.refreshFolder(currentFolderRoot);
          renderFileTree();
        }
        break;
      }
      case 'moveTo': {
        if (!tab.filePath || !window.editorAPI?.moveFile) break;
        if (tab.dirty) await saveTab(tab, false);
        const res = await window.editorAPI.moveFile(tab.filePath);
        if (!res) break;
        if (res.error || !res.filePath) {
          notify(t('dialog.moveFailed'), res.error ?? t('common.unknownError'));
          break;
        }
        tab.filePath = res.filePath;
        tab.title = baseNameOf(res.filePath);
        syncWindowContext(tab);
        renderTabs();
        break;
      }
      case 'properties':
        await showProperties();
        break;
      case 'exportPrevious':
        if (lastExportKind) {
          // Re-run through the same path the menu uses
          const kind = lastExportKind;
          ensureRenderedView();
          if (kind === 'html') await window.editorAPI?.exportHtml(tab.title, buildExportHtml(writeEl, tab.title));
          else if (kind === 'pdf') await window.editorAPI?.exportPdf(tab.title);
          else await window.editorAPI?.exportPandoc(tab.title, getCurrentMarkdown(), kind as PandocExportFormat);
        } else {
          notify(t('notify.exportPrevious'), t('notify.noPreviousExport'));
        }
        break;
      case 'lineEnding': {
        const next: LineEnding = arg === 'crlf' ? 'crlf' : 'lf';
        if (tab.lineEnding !== next) {
          tab.lineEnding = next;
          // A saved file becomes dirty (switching back clears it again); an untitled one has
          // nothing on disk to differ from.
          if (tab.filePath) refreshDirty(tab, getCurrentMarkdown());
          else tab.cleanLineEnding = next;
          syncWindowContext(tab);
          renderTabs();
        }
        break;
      }
      case 'copyToWord':
      case 'copyNoTheme': {
        ensureRenderedView();
        const sel = window.getSelection();
        const holder = document.createElement('div');
        if (sel && sel.rangeCount > 0 && !sel.isCollapsed && writeEl.contains(sel.anchorNode)) {
          holder.appendChild(sel.getRangeAt(0).cloneContents());
        } else {
          holder.appendChild(writeEl.cloneNode(true));
        }
        const fragment = cleanExportFragment(holder);
        const html = action === 'copyToWord' ? buildWordHtml(fragment) : stripPresentation(fragment).innerHTML;
        await writeRichClipboard(html, fragment.innerText || fragment.textContent || '');
        break;
      }
      case 'copyMathML':
      case 'copyTeX': {
        const math = getLastActiveMath();
        if (!math || !math.latex.trim()) {
          notify(t('notify.copyMath'), t('notify.clickMathFirst'));
          break;
        }
        if (action === 'copyTeX') {
          await copyText(math.display ? `$$\n${math.latex}\n$$` : `$${math.latex}$`);
        } else {
          const mml = await texToMathML(math.latex, math.display);
          if (mml) await copyText(mml);
          else notify(t('notify.copyMathML'), t('notify.mathMLFailed'));
        }
        break;
      }
      case 'codeIndent':
        if (!autoIndentActiveCodeBlock(arg === 'all')) {
          notify(t('notify.autoIndent'), t('notify.clickCodeFirst'));
        }
        break;
      case 'insertLinkByUrl': {
        ensureRenderedView();
        const selected = editor.getSelectionText();
        const res = await showPromptDialog({
          title: t('dialog.insertLink'),
          fields: [
            { name: 'href', label: 'URL', placeholder: t('dialog.linkUrlPlaceholder') },
            {
              name: 'text',
              label: t('dialog.linkText'),
              value: selected,
              placeholder: t('dialog.linkTextPlaceholder')
            },
            { name: 'title', label: t('dialog.linkTitle'), placeholder: t('dialog.linkTitlePlaceholder') }
          ],
          okLabel: t('common.insert'),
          required: 'href'
        });
        if (res) editor.insertLink({ href: res.href, text: res.text || undefined, title: res.title });
        break;
      }
      case 'insertImageByUrl': {
        ensureRenderedView();
        const res = await showPromptDialog({
          title: t('dialog.insertWebImage'),
          fields: [
            { name: 'src', label: t('dialog.imageUrl'), placeholder: 'https://example.com/image.png' },
            { name: 'alt', label: t('dialog.altText'), placeholder: t('dialog.altPlaceholder') }
          ],
          okLabel: t('common.insert'),
          required: 'src'
        });
        if (res) await editor.insertImageFromSource({ src: res.src.trim(), alt: res.alt.trim() || t('doc.imageAlt') });
        break;
      }
      case 'toggleOutlinePopover':
        toggleOutlinePopover();
        break;
      case 'toggleWordCount':
        if (wordCountPopover) {
          updateStats();
          wordCountPopover.hidden = !wordCountPopover.hidden;
        }
        break;
      case 'switchTab': {
        if (tabs.length < 2) break;
        const idx = tabs.findIndex((t) => t.id === activeTabId);
        const dir = Number(arg) < 0 ? -1 : 1;
        switchToTab(tabs[(idx + dir + tabs.length) % tabs.length].id);
        break;
      }
      case 'openText': {
        const payload = arg as { title?: string; content?: string } | undefined;
        if (payload?.content) {
          openInTab({
            title: payload.title ?? t('doc.generic'),
            filePath: null,
            content: payload.content,
            isGuide: true
          });
        }
        break;
      }
      case 'openSettingsPane':
        await openSettingsPane(String(arg ?? 'general'));
        break;
      case 'setCustomTheme': {
        const name = String(arg ?? '');
        currentSettings = { ...currentSettings, customTheme: name };
        await applyCustomTheme(name);
        if (window.editorAPI?.saveSettings) {
          currentSettings = await window.editorAPI.saveSettings({ customTheme: name });
        }
        break;
      }
      default:
        break;
    }
  };
  window.editorAPI?.onMenuAction?.(dispatchAction);

  // Theme options in the footer picker include user themes from <userData>/themes
  if (window.editorAPI?.listUserThemes && themeSelectEl) {
    void window.editorAPI.listUserThemes().then((names) => {
      if (names.length === 0) return;
      const group = document.createElement('optgroup');
      group.label = t('settings.userThemes');
      for (const name of names) {
        const opt = document.createElement('option');
        opt.value = `user:${name}`;
        opt.textContent = name;
        group.appendChild(opt);
      }
      themeSelectEl.appendChild(group);
      if (currentSettings.customTheme) themeSelectEl.value = `user:${currentSettings.customTheme}`;
    });
    themeSelectEl.addEventListener(
      'change',
      (e) => {
        if (!themeSelectEl.value.startsWith('user:')) return;
        e.stopImmediatePropagation();
        const name = themeSelectEl.value.slice(5);
        currentSettings = { ...currentSettings, customTheme: name };
        void applyCustomTheme(name);
        void window.editorAPI?.saveSettings({ customTheme: name });
      },
      { capture: true }
    );
  }

  // ---- sidebar footer (＋ / folder / ⋮ menu / outline toggle) & status bar icons ----
  const sbMenu = document.getElementById('sidebar-more-menu');
  const sbMoreBtn = document.getElementById('btn-sb-more');
  const closeSbMenu = () => {
    if (sbMenu) sbMenu.hidden = true;
    sbMoreBtn?.classList.remove('is-active');
  };
  const SORT_LABELS: Record<FileSortMode, [string, string, string]> = {
    natural: [t('sort.natural'), '1 → 9', '9 → 1'],
    name: [t('sort.name'), 'A → Z', 'Z → A'],
    modified: [t('sort.modified'), t('sort.newestFirst'), t('sort.oldestFirst')],
    created: [t('sort.created'), t('sort.newestFirst'), t('sort.oldestFirst')]
  };
  const syncSortButtons = () => {
    document.querySelectorAll<HTMLButtonElement>('.sb-sort-btn[data-sort]').forEach((b) => {
      const mode = b.dataset.sort as FileSortMode;
      const active = mode === fileSortMode;
      const reversed = active && fileSortOpts.reverse;
      b.classList.toggle('is-active', active);
      b.innerHTML = sortIconSvg(mode, reversed, 17);
      const [label, asc, desc] = SORT_LABELS[mode];
      b.removeAttribute('title');
      b.dataset.tip = active ? t('sort.activeTip', { label, direction: reversed ? desc : asc }) : label;
    });
    const groupBtn = document.getElementById('btn-sort-group');
    if (groupBtn) {
      groupBtn.innerHTML = iconSvg('groupFolders', 17);
      groupBtn.classList.toggle('is-active', fileSortOpts.groupFolders);
      groupBtn.removeAttribute('title');
      groupBtn.dataset.tip = fileSortOpts.groupFolders ? t('sidebar.groupFoldersOn') : t('sidebar.groupFoldersOff');
    }
  };
  const persistSort = () => {
    try {
      localStorage.setItem(FILE_SORT_STORAGE_KEY, fileSortMode);
      localStorage.setItem(FILE_SORT_OPTS_STORAGE_KEY, JSON.stringify(fileSortOpts));
    } catch {
      // Ignore storage errors
    }
  };
  const openFolderAt = async (dirPath: string) => {
    const res = await window.editorAPI?.openFolderPath?.(dirPath);
    if (!res) return;
    currentFolderRoot = res.rootPath;
    currentTree = res.tree;
    applySidebarVisibility(true);
    setSidebarTab('files');
    renderFileTree();
  };
  openFolderAtRef.current = openFolderAt;
  // Reopen the folder that was open before a language-change reload
  if (reloadSession?.folderRoot) void openFolderAt(reloadSession.folderRoot);
  const locMenu = document.getElementById('sidebar-location-menu');
  const footerFolderBtn = document.getElementById('sidebar-footer-folder');
  const closeLocMenu = () => {
    if (locMenu) locMenu.hidden = true;
    footerFolderBtn?.classList.remove('is-active');
  };
  const renderRecentFolders = async (hostId = 'sidebar-recent-folders') => {
    const host = document.getElementById(hostId);
    if (!host) return;
    host.innerHTML = '';
    const folders = (await window.editorAPI?.listRecentFolders?.()) ?? [];
    if (folders.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sb-recent-empty';
      empty.textContent = t('sidebar.noRecentFolders');
      host.appendChild(empty);
      return;
    }
    for (const dir of folders.slice(0, 8)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isCurrent = Boolean(currentFolderRoot && dir.toLowerCase() === currentFolderRoot.toLowerCase());
      btn.className = `sb-recent-item${isCurrent ? ' is-current' : ''}`;
      btn.title = dir;
      const name = document.createElement('span');
      name.className = 'sb-recent-name';
      name.innerHTML = iconSvg('folder', 14);
      name.append(` ${baseNameOf(dir)}`);
      btn.appendChild(name);
      btn.addEventListener('click', () => {
        closeSbMenu();
        closeLocMenu();
        void openFolderAt(dir);
      });
      host.appendChild(btn);
    }
  };
  sbMoreBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!sbMenu) return;
    const willOpen = sbMenu.hidden;
    sbMenu.hidden = !willOpen;
    sbMoreBtn.classList.toggle('is-active', willOpen);
    if (willOpen) {
      closeLocMenu();
      syncSortButtons();
      void renderRecentFolders();
    }
  });
  document.getElementById('btn-sb-more-close')?.addEventListener('click', closeSbMenu);
  document.addEventListener('mousedown', (e) => {
    const t = e.target as Node;
    if (sbMenu && !sbMenu.hidden && !sbMenu.contains(t) && !sbMoreBtn?.contains(t)) closeSbMenu();
    if (locMenu && !locMenu.hidden && !locMenu.contains(t) && !footerFolderBtn?.contains(t)) closeLocMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (sbMenu && !sbMenu.hidden) closeSbMenu();
    if (locMenu && !locMenu.hidden) closeLocMenu();
  });
  sbMenu?.querySelectorAll<HTMLButtonElement>('[data-sb-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.sbAction;
      closeSbMenu();
      if (action === 'newFile') {
        document.getElementById('btn-tree-new-file')?.click();
      } else if (action === 'search') {
        applySidebarVisibility(true);
        setSidebarTab('search');
        sidebarSearchInput?.focus();
      } else if (action === 'reveal') {
        const target = currentFolderRoot ?? getActiveTab().filePath;
        if (target) void window.editorAPI?.revealInFolder(target);
      }
      // openFolder / refresh are handled by their existing #btn-tree-* listeners
    });
  });
  document.querySelectorAll<HTMLButtonElement>('.sb-sort-btn[data-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.sort as FileSortMode;
      if (!FILE_SORT_MODES.includes(mode)) return;
      // Clicking the active order flips its direction; another order starts in its default direction
      if (mode === fileSortMode) fileSortOpts.reverse = !fileSortOpts.reverse;
      else {
        fileSortMode = mode;
        fileSortOpts.reverse = false;
      }
      persistSort();
      syncSortButtons();
      renderFileTree();
    });
  });
  document.getElementById('btn-sort-group')?.addEventListener('click', () => {
    fileSortOpts.groupFolders = !fileSortOpts.groupFolders;
    persistSort();
    syncSortButtons();
    renderFileTree();
  });
  syncSortButtons();
  footerFolderBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!locMenu) return;
    const willOpen = locMenu.hidden;
    closeSbMenu();
    locMenu.hidden = !willOpen;
    footerFolderBtn.classList.toggle('is-active', willOpen);
    if (willOpen) {
      locMenu.querySelectorAll<HTMLElement>('[data-needs-folder]').forEach((el) => {
        el.hidden = !currentFolderRoot;
      });
      void renderRecentFolders('sidebar-location-recent');
    }
  });
  locMenu?.querySelectorAll<HTMLButtonElement>('[data-loc-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.locAction;
      closeLocMenu();
      if (action === 'openFolder') void triggerOpenFolder();
      else if (action === 'reveal' && currentFolderRoot) void window.editorAPI?.revealInFolder(currentFolderRoot);
      else if (action === 'refresh') document.getElementById('btn-tree-refresh')?.click();
    });
  });
  document.getElementById('btn-sb-outline')?.addEventListener('click', () => {
    const outlineActive = document.getElementById('sidebar-pane-outline')?.classList.contains('is-active');
    setSidebarTab(outlineActive ? 'files' : 'outline');
    document.getElementById('btn-sb-outline')?.classList.toggle('is-active', !outlineActive);
  });
  // Static chrome buttons declare their glyph with data-icon; swap the text fallback for SVG
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    el.innerHTML = iconSvg(el.dataset.icon as IconName, 16);
  });
  document
    .getElementById('btn-status-sidebar')
    ?.addEventListener('click', () => applySidebarVisibility(!sidebarVisible));
  document.getElementById('btn-status-source')?.addEventListener('click', () => toggleSourceMode());
  applySidebarVisibility(sidebarVisible);
  renderFileTree();

  // ---- HTML context menus (replaces the native menu and its "Inspect Element") & tooltips ----
  const refreshFolderTree = async () => {
    if (currentFolderRoot && window.editorAPI?.refreshFolder) {
      currentTree = await window.editorAPI.refreshFolder(currentFolderRoot);
    }
    renderFileTree();
  };
  // Files created, renamed or deleted outside the app (Explorer, other editors)
  let folderRefreshBusy = false;
  let folderRefreshQueued = false;
  const refreshTreeFromDisk = async () => {
    if (!currentFolderRoot || !window.editorAPI?.refreshFolder) return;
    if (folderRefreshBusy) {
      folderRefreshQueued = true;
      return;
    }
    folderRefreshBusy = true;
    try {
      const root = currentFolderRoot;
      const tree = await window.editorAPI.refreshFolder(root);
      // Skip the re-render (and its scroll/focus churn) when nothing visible changed
      if (root === currentFolderRoot && JSON.stringify(tree) !== JSON.stringify(currentTree)) {
        currentTree = tree;
        renderFileTree();
      }
    } finally {
      folderRefreshBusy = false;
      if (folderRefreshQueued) {
        folderRefreshQueued = false;
        void refreshTreeFromDisk();
      }
    }
  };
  window.editorAPI?.onFolderChangedOnDisk?.(({ rootPath }) => {
    if (currentFolderRoot && rootPath === currentFolderRoot) void refreshTreeFromDisk();
  });
  // Safety net for drives where change notifications are unreliable (network shares, etc.)
  window.addEventListener('focus', () => void refreshTreeFromDisk());
  const samePath = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const isUnder = (p: string, dir: string) =>
    p.toLowerCase().startsWith(`${dir.toLowerCase()}\\`) || p.toLowerCase().startsWith(`${dir.toLowerCase()}/`);
  installTooltips();
  installContextMenus({
    editor,
    isSourceMode: () => isSourceMode,
    exitSourceMode: () => {
      if (isSourceMode) toggleSourceMode();
    },
    isReadOnly: () => readOnlyMode,
    sourceHasSelection: () => Boolean(sourceCm && !sourceCm.state.selection.main.empty),
    dispatchFormat,
    dispatchAction,
    copyText: async (text) => {
      await copyText(text);
    },
    notify,
    insertImage: () => void insertImageViaDialog(),
    getFolderRoot: () => currentFolderRoot,
    getViewMode: () => fileViewMode,
    setViewMode: (mode) => setFileViewMode(mode),
    openFile: (path) => void openFolderItem(path),
    newFileIn: createFileIn,
    refreshFolder: refreshFolderTree,
    openFolder: () => void triggerOpenFolder(),
    showSidebarSearch: () => dispatchView('sidebar:search'),
    showSidebarFiles: () => dispatchView('sidebar:files'),
    onPathRenamed: (oldPath, newPath) => {
      for (const t of tabs) {
        if (!t.filePath) continue;
        if (samePath(t.filePath, oldPath)) {
          t.filePath = newPath;
          t.title = baseNameOf(newPath);
        } else if (isUnder(t.filePath, oldPath)) {
          t.filePath = newPath + t.filePath.slice(oldPath.length);
        }
      }
      syncWindowContext(getActiveTab());
      renderTabs();
    },
    onPathTrashed: (path) => {
      let affected = false;
      for (const t of tabs) {
        if (t.filePath && (samePath(t.filePath, path) || isUnder(t.filePath, path))) {
          // Keep the content so it can be saved again elsewhere
          t.filePath = null;
          t.dirty = true;
          t.cleanMarkdown = null;
          affected = true;
        }
      }
      if (affected) {
        syncWindowContext(getActiveTab());
        renderTabs();
      }
    },
    getTabs: () => tabs.map((t) => ({ id: t.id, filePath: t.filePath, title: t.title })),
    switchToTab,
    closeTab,
    saveTabAs: (id) => {
      const t = tabs.find((x) => x.id === id);
      if (!t) return;
      if (t.id !== activeTabId) switchToTab(t.id);
      void saveTab(getActiveTab(), true);
    },
    newTab: () => openInTab({ title: t('doc.untitled'), filePath: null, content: '' }),
    canReopenClosed: () => closedTabs.length > 0,
    getHeadings: () => editor.getHeadings(),
    jumpToHeading: (pos) => {
      if (isSourceMode) toggleSourceMode();
      editor.scrollToPos(pos);
    },
    toggleOutlinePopover: () => toggleOutlinePopover(),
    getViewState,
    toggleCleanView: () => toggleCleanView(),
    setChromePart: (part, visible) => void setChromePart(part, visible)
  });

  // Tell the main process the page is ready, so closing the window asks about unsaved work.
  void window.editorAPI?.rendererReady?.();
  syncUiState();
}

/** Editor-only UI that must never leak into exported HTML / copied HTML. */
const EDITOR_ONLY_SELECTORS = [
  '.pm-md-meta',
  '.pm-table-toolbar',
  '.pm-image-actions',
  '.pm-image-resize-handle',
  '.pm-html-block-header',
  '.pm-fences-header',
  '.pm-fences-footer',
  '.pm-fences-title',
  '.pm-mathblock-editor',
  '.pm-inline-math-editor',
  '.pm-marker-widget',
  '[data-marker-widget]',
  'input.pm-fences-lang-input'
];

/** Strips editing chrome and replaces live CodeMirror hosts with static <pre><code>. */
function cleanExportFragment(root: HTMLElement): HTMLElement {
  root.querySelectorAll('.pm-fences').forEach((fence) => {
    const el = fence as HTMLElement;
    const lang = el.getAttribute('data-language') ?? '';
    const title = parseCodeMeta(el.getAttribute('data-meta')).title;
    if (title) {
      // `title="fib.py"` → caption right above the block (survives 테마 스타일 없이 복사 as a <div>).
      const caption = document.createElement('div');
      caption.className = 'md-code-title';
      caption.textContent = title;
      el.before(caption);
    }
    const preview = el.querySelector('.pm-diagram-preview');
    if (preview && preview.innerHTML.trim() && el.classList.contains('pm-diagram-block')) {
      const fig = document.createElement('figure');
      fig.className = 'md-diagram';
      fig.innerHTML = preview.innerHTML;
      el.replaceWith(fig);
      return;
    }
    const lines = Array.from(el.querySelectorAll('.cm-line'));
    const numbered = el.classList.contains('pm-fences-numbered');
    const highlighted = lines.some((line) => line.classList.contains('cm-hl-line'));
    const pre = document.createElement('pre');
    const codeEl = document.createElement('code');
    if (lang) codeEl.className = `language-${lang}`;
    if (numbered || highlighted) {
      // One span per line so numbers (CSS counter, never part of the copied text) and
      // `{2,4-6}` highlights survive export. Plain `<pre><code>` otherwise, as before.
      pre.className = numbered ? 'md-code md-code-numbered' : 'md-code';
      if (numbered) {
        const start = parseCodeMeta(el.getAttribute('data-meta')).start;
        if (start !== 1) pre.style.setProperty('counter-reset', `md-line ${start - 1}`);
      }
      lines.forEach((line, i) => {
        if (i > 0) codeEl.appendChild(document.createTextNode('\n'));
        const span = document.createElement('span');
        span.className = line.classList.contains('cm-hl-line') ? 'line highlighted' : 'line';
        span.textContent = line.textContent ?? '';
        codeEl.appendChild(span);
      });
    } else {
      codeEl.textContent = lines.map((line) => line.textContent ?? '').join('\n');
    }
    pre.appendChild(codeEl);
    el.replaceWith(pre);
  });
  root.querySelectorAll(EDITOR_ONLY_SELECTORS.join(',')).forEach((n) => n.remove());
  root.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'));
  root.querySelectorAll('[spellcheck]').forEach((n) => n.removeAttribute('spellcheck'));
  return root;
}

/** Removes classes/inline styles/data attributes so only semantic HTML remains (테마 스타일 없이 복사). */
function stripPresentation(root: HTMLElement): HTMLElement {
  root.querySelectorAll('*').forEach((el) => {
    el.removeAttribute('class');
    el.removeAttribute('style');
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.startsWith('data-') || attr.name.startsWith('aria-')) el.removeAttribute(attr.name);
    }
  });
  return root;
}

/**
 * HTML tuned for pasting into MS Word: semantic markup plus inline styles Word understands
 * (fonts, table borders, code shading). Math/diagram SVGs stay as images Word can embed.
 */
function buildWordHtml(fragment: HTMLElement): string {
  const root = stripPresentation(fragment.cloneNode(true) as HTMLElement);
  const style = (selector: string, css: string) =>
    root.querySelectorAll<HTMLElement>(selector).forEach((el) => el.setAttribute('style', css));
  style('table', 'border-collapse:collapse;border:1px solid #bfbfbf;');
  style('th', 'border:1px solid #bfbfbf;padding:4px 8px;background:#f2f2f2;font-weight:bold;text-align:left;');
  style('td', 'border:1px solid #bfbfbf;padding:4px 8px;');
  style(
    'pre',
    'background:#f6f8fa;border:1px solid #e1e4e8;padding:8px;font-family:Consolas,monospace;font-size:10pt;'
  );
  style('code', 'font-family:Consolas,monospace;background:#f6f8fa;');
  style('blockquote', 'margin:0 0 0 12pt;padding-left:8pt;border-left:3pt solid #d0d7de;color:#57606a;');
  return `<html><head><meta charset="utf-8"></head><body style="font-family:'Malgun Gothic','Segoe UI',sans-serif;font-size:11pt;">${root.innerHTML}</body></html>`;
}

/** Collects the app's same-origin CSS so exported HTML keeps the active theme's look. */
function collectDocumentCss(): string {
  const chunks: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) chunks.push(rule.cssText);
    } catch {
      // Cross-origin stylesheet: skip
    }
  }
  return chunks.join('\n');
}

/** Builds a standalone themed HTML document from the rendered editor surface . */
function buildExportHtml(writeEl: HTMLElement, title: string): string {
  const clone = cleanExportFragment(writeEl.cloneNode(true) as HTMLElement);
  clone.removeAttribute('style');
  clone.classList.remove('is-focus-mode', 'is-typewriter-mode', 'is-readonly-mode');
  const theme = document.documentElement.getAttribute('data-theme') ?? 'default';
  const userTheme = document.documentElement.getAttribute('data-user-theme');
  const safeTitle = escapeHtml(title.replace(/\.[^.]+$/, ''));
  const fontSize = writeEl.style.fontSize ? `#write { font-size: ${writeEl.style.fontSize}; }` : '';
  return `<!doctype html>
<html lang="${getLocale()}" data-theme="${theme}"${userTheme ? ` data-user-theme="${escapeHtml(userTheme)}"` : ''}>
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="generator" content="markdown-editor" />
<title>${safeTitle}</title>
<style>
${collectDocumentCss()}
/* export overrides */
html, body { height: auto !important; overflow: visible !important; }
body { margin: 0; background: var(--bg-color, #fff); }
#write { max-width: 860px; margin: 0 auto; padding: 32px 28px 64px; outline: none; }
#write .pm-md-focus { outline: none !important; box-shadow: none !important; }
figure.md-diagram { margin: 1em 0; text-align: center; }
figure.md-diagram svg { max-width: 100%; height: auto; }
${fontSize}
</style>
</head>
<body>
<div id="write" class="write">
${clone.innerHTML}
</div>
</body>
</html>`;
}

/** Parses "from => to" lines from the settings textarea into text replacement rules. */
function parseTextReplacements(raw: string): AppSettings['textReplacements'] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const idx = line.indexOf('=>');
      if (idx <= 0) return null;
      const from = line.slice(0, idx).trim();
      const to = line.slice(idx + 2).trim();
      return from ? { from, to } : null;
    })
    .filter((r): r is { from: string; to: string } => r !== null);
}

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

bootstrap();
