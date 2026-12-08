/**
 * @fileoverview Renderer application controller managing multi-tab documents,
 * Korean sidebar (file tree, live outline, folder/document search), find/replace bar,
 * focus/typewriter/read-only/source modes, theme switching, and draft recovery.
 *
 * This file is the orchestrator: `bootstrap()` looks up the elements, creates the shared
 * `AppContext` (app/context.ts), creates the feature modules in app/, then the editor, and
 * installs the modules' listeners in a fixed order (some listeners share a target and event).
 */

// Must stay the first import: sets the UI language before other modules evaluate.
import './initLocale';
// Open Sans (SIL OFL 1.1) bundled for the default GitHub-like theme, works offline
import '@fontsource/open-sans/400.css';
import '@fontsource/open-sans/400-italic.css';
import '@fontsource/open-sans/600.css';
import '@fontsource/open-sans/700.css';
// Handwriting face of the study document style (cover and card titles); loaded per unicode-range.
import '@fontsource/gaegu/400.css';
import '@fontsource/gaegu/700.css';
import './styles/editor.css';
import './styles/markers.css';
import { DEFAULT_SETTINGS, mergeAppSettings, normalizeThemeId, themeLabel } from '../shared/settings';
import { applyDomI18n } from './i18nDom';
import { createMarkdownEditor } from './editor/createEditor';
import { createShortcutController } from './shortcutEditor';
import { ensureMathJax } from './editor/math/mathjaxEngine';
import { resolveInitialDocument } from './app/util';
import {
  takeReloadSession,
  FILE_VIEW_MODE_STORAGE_KEY,
  readStoredSortOptions,
  readStoredSortMode
} from './app/session';
import type { AppContext, EditorTab, ClosedTabRecord, AppElements } from './app/context';
import { createTabs } from './app/tabs';
import { createSourceMode } from './app/sourceMode';
import { createStatusBar } from './app/statusBar';
import { createOutline } from './app/outline';
import { createFindBar } from './app/findBar';
import { createSidebar } from './app/sidebar';
import { installSidebarFooter } from './app/sidebarFooter';
import { createView } from './app/view';
import { createDrafts } from './app/drafts';
import { createSettingsModal } from './app/settingsModal';
import { createToolbar } from './app/toolbar';
import { createQuickOpen } from './app/quickOpen';
import { installGlobalKeys } from './app/keyboard';
import { createMenuActions } from './app/menuActions';
import { installFileChangeBanner, installFileDrop } from './app/fileEvents';
import { installAppContextMenus } from './app/contextMenuWiring';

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

  const els: AppElements = {
    writeEl,
    sourceHost,
    editorScrollEl,
    wordCountLabel,
    filePathLabel,
    dirtyIndicator,
    btnSourceToggle,
    btnHelpMenu,
    helpDropdownMenu,
    sidebarEl,
    sidebarResizerEl,
    tabListEl,
    outlineListEl,
    fileTreeHostEl,
    sidebarFolderLabel,
    sidebarSearchInput,
    sidebarSearchResultsEl,
    searchPanelEl,
    searchInputEl,
    replaceRowEl,
    replaceInputEl,
    searchCountEl,
    draftBannerEl,
    themeSelectEl,
    wordCountPopover,
    quickOpenBackdrop,
    quickOpenInput,
    quickOpenList,
    settingsModal
  };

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

  // Shared mutable state: feature modules read and write it through `ctx` at call time.
  const ctx = {
    els,
    initialDoc,
    reloadSession,
    makeId,
    tabs,
    closedTabs,
    activeTabId: tabs[Math.min(Math.max(0, Math.trunc(Number(reloadSession?.activeIndex) || 0)), tabs.length - 1)].id,
    isSourceMode: false,
    sourceCm: null,
    currentFolderRoot: null,
    currentTree: [],
    fileViewMode: localStorage.getItem(FILE_VIEW_MODE_STORAGE_KEY) === 'tree' ? 'tree' : 'list',
    fileSortMode: readStoredSortMode(),
    fileSortOpts: readStoredSortOptions(),
    focusMode: false,
    typewriterMode: false,
    readOnlyMode: false,
    sidebarVisible: !initialDoc.isGuide,
    cleanView: false,
    currentSettings: mergeAppSettings(DEFAULT_SETTINGS),
    recentFilePaths: []
  } as Partial<AppContext> as AppContext;

  // Feature modules only define functions here; listeners are installed further below, in the
  // original order.
  ctx.tabsApi = createTabs(ctx);
  ctx.source = createSourceMode(ctx);
  ctx.status = createStatusBar(ctx);
  ctx.outline = createOutline(ctx);
  ctx.find = createFindBar(ctx);
  ctx.sidebar = createSidebar(ctx);
  ctx.drafts = createDrafts(ctx);
  ctx.settingsUi = createSettingsModal(ctx);
  ctx.toolbar = createToolbar(ctx);
  ctx.quickOpen = createQuickOpen(ctx);
  ctx.actions = createMenuActions(ctx);

  ctx.editor = createMarkdownEditor(writeEl, ctx.tabsApi.getActiveTab().content, {
    scrollContainer: editorScrollEl,
    getActiveFilePath: () => ctx.tabsApi.getActiveTab().filePath,
    onChange: (md) => {
      const tab = ctx.tabsApi.getActiveTab();
      tab.content = md;
      ctx.tabsApi.refreshDirty(tab, md);
      ctx.tabsApi.syncWindowContext(tab);
      ctx.tabsApi.renderTabs();
      ctx.status.scheduleChromeRefresh();
      ctx.find.updateSearchCountBadge();
      ctx.drafts.scheduleDraftPersist();
      ctx.tabsApi.scheduleAutoSave();
    },
    onSelectionChange: () => ctx.status.scheduleChromeRefresh()
  });
  ctx.tabsApi.captureCleanBaseline(ctx.tabsApi.getActiveTab());

  ctx.view = createView(ctx);

  ctx.view.restoreSettings();
  ctx.drafts.installDraftBanner();

  // Initial UI sync
  ctx.sidebar.applySidebarVisibility(ctx.sidebarVisible);
  ctx.tabsApi.syncWindowContext(ctx.tabsApi.getActiveTab());
  ctx.sidebar.syncFileViewModeButtons();
  ctx.tabsApi.renderTabs();
  ctx.status.updateStats();
  ctx.outline.renderOutline();
  ctx.sidebar.renderFileTree();
  ctx.view.syncModeBadges();
  void ensureMathJax();

  ctx.sidebar.install();
  ctx.find.install();
  ctx.toolbar.install();
  ctx.status.installWordCountPopover();
  ctx.quickOpen.install();

  // User-customizable shortcuts (Settings → 단축키) + key guard for remapped editor keys
  ctx.shortcutController = createShortcutController(window.editorAPI);
  void ctx.shortcutController.refresh();

  ctx.settingsUi.install();
  ctx.view.installModeBadges();
  installGlobalKeys(ctx);
  ctx.actions.installMenuBindings();

  ctx.view.reloadTabFromDiskRef.current = (tab) => ctx.tabsApi.reloadTabFromDisk(tab);

  installFileChangeBanner(ctx);
  ctx.drafts.installCloseGuard();
  ctx.drafts.installLocaleReload();
  installFileDrop(ctx);
  ctx.outline.installPopoverListeners();
  ctx.actions.installMenuAction();
  ctx.view.installUserThemes();
  installSidebarFooter(ctx);
  ctx.sidebar.installFolderWatch();
  installAppContextMenus(ctx);

  // Tell the main process the page is ready, so closing the window asks about unsaved work.
  void window.editorAPI?.rendererReady?.();
  ctx.tabsApi.syncUiState();
}

bootstrap();
