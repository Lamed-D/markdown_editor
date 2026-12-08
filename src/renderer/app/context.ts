/**
 * @fileoverview Shared state of the renderer application. `bootstrap()` (App.ts) creates one
 * `AppContext` and hands it to every feature module; modules read and write the shared values
 * through it at call time, so a value reassigned by one module (`activeTabId`, `isSourceMode`,
 * `currentSettings`, …) is seen by all others. Each feature module's API is stored on the context
 * as well, so modules call each other through `ctx.<module>.<fn>()`.
 */

import type { EditorView as CMView } from '@codemirror/view';
import type { FileTreeNode } from '../../preload/index';
import type { FileSortMode, FileSortOptions, FileViewMode } from '../../shared/fileView';
import type { HelpGuideId } from '../../shared/helpGuides';
import type { Locale } from '../../shared/i18n';
import type { AppSettings, LineEnding } from '../../shared/settings';
import type { EditorState } from '../../core/editor';
import type { MarkdownEditorController } from '../editor/createEditor';
import type { ShortcutController } from '../shortcutEditor';
import type { ReloadSessionSnapshot } from './session';

export interface EditorTab {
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

export interface ClosedTabRecord {
  title: string;
  filePath: string | null;
  content: string;
}

export interface InitialDocument {
  title: string;
  label: string;
  content: string;
  isGuide: boolean;
}

export interface OpenTabOptions {
  title: string;
  filePath: string | null;
  content: string;
  dirty?: boolean;
  isGuide?: boolean;
  encoding?: string;
}

/** Elements looked up once at startup (`writeEl` / `sourceHost` are required to boot). */
export interface AppElements {
  writeEl: HTMLElement;
  sourceHost: HTMLElement;
  editorScrollEl: HTMLElement | null;
  wordCountLabel: HTMLElement | null;
  filePathLabel: HTMLElement | null;
  dirtyIndicator: HTMLElement | null;
  btnSourceToggle: HTMLElement | null;
  btnHelpMenu: HTMLElement | null;
  helpDropdownMenu: HTMLElement | null;

  sidebarEl: HTMLElement | null;
  sidebarResizerEl: HTMLElement | null;
  tabListEl: HTMLElement | null;
  outlineListEl: HTMLElement | null;
  fileTreeHostEl: HTMLElement | null;
  sidebarFolderLabel: HTMLElement | null;
  sidebarSearchInput: HTMLInputElement | null;
  sidebarSearchResultsEl: HTMLElement | null;

  searchPanelEl: HTMLElement | null;
  searchInputEl: HTMLInputElement | null;
  replaceRowEl: HTMLElement | null;
  replaceInputEl: HTMLInputElement | null;
  searchCountEl: HTMLElement | null;

  draftBannerEl: HTMLElement | null;
  themeSelectEl: HTMLSelectElement | null;
  wordCountPopover: HTMLElement | null;
  quickOpenBackdrop: HTMLElement | null;
  quickOpenInput: HTMLInputElement | null;
  quickOpenList: HTMLElement | null;
  settingsModal: HTMLElement | null;
}

export type SidebarTabName = 'files' | 'outline' | 'search';
export type ChromePartName = 'toolbar' | 'tabBar' | 'statusBar' | 'sidebar';

export interface AppViewState {
  clean: boolean;
  toolbar: boolean;
  tabBar: boolean;
  statusBar: boolean;
  sidebar: boolean;
}

/** Tabs, dirty tracking, saving and loading documents (app/tabs.ts). */
export interface TabsApi {
  getActiveTab(): EditorTab;
  getCurrentMarkdown(): string;
  refreshDirty(tab: EditorTab, markdown: string): void;
  markClean(tab: EditorTab, markdown: string): void;
  captureCleanBaseline(tab: EditorTab): void;
  syncWindowContext(tab: EditorTab): void;
  syncUiState(): void;
  loadTabIntoEditor(tab: EditorTab): void;
  stashActiveTab(): void;
  normalizeIncoming(content: string): { content: string; lineEnding: LineEnding };
  renderTabs(): void;
  switchToTab(tabId: string): void;
  openInTab(opts: OpenTabOptions): void;
  closeTab(tabId: string): void;
  saveTab(tab: EditorTab, saveAs: boolean, background?: boolean): Promise<boolean>;
  saveActiveTab(saveAs: boolean): Promise<boolean>;
  scheduleAutoSave(): void;
  reloadTabFromDisk(tab: EditorTab, encoding?: string | null): Promise<void>;
}

/** Markdown source mode (app/sourceMode.ts). */
export interface SourceModeApi {
  sourceSelectionText(): string;
  toggleSourceMode(): void;
  ensureRenderedView(): void;
}

/** Status bar word count (app/statusBar.ts). */
export interface StatusBarApi {
  updateStats(): void;
  scheduleChromeRefresh(): void;
  installWordCountPopover(): void;
}

/** Sidebar outline and the outline popover (app/outline.ts). */
export interface OutlineApi {
  renderOutline(): void;
  toggleOutlinePopover(): void;
  installPopoverListeners(): void;
}

/** Find / replace bar (app/findBar.ts). */
export interface FindBarApi {
  updateSearchCountBadge(): void;
  openFindPanel(withReplace: boolean): void;
  install(): void;
}

/** Sidebar file list / tree, folder search and visibility (app/sidebar.ts). */
export interface SidebarApi {
  openFolderItem(filePath: string): Promise<void>;
  renderFileTree(): void;
  setSidebarTab(tabName: SidebarTabName): void;
  applySidebarVisibility(visible: boolean): void;
  setFileViewMode(mode: FileViewMode): void;
  syncFileViewModeButtons(): void;
  triggerOpenFolder(): Promise<void>;
  createFileIn(dir: string): Promise<void>;
  refreshFolderTree(): Promise<void>;
  openFolderAtRef: { current: ((dir: string) => Promise<void>) | null };
  install(): void;
  installFolderWatch(): void;
}

/** Theme, chrome visibility, clean view, view modes and applying settings (app/view.ts). */
export interface ViewApi {
  syncModeBadges(): void;
  setTheme(theme: string): void;
  applyCustomTheme(name: string): Promise<void>;
  applyChromeVisibility(): void;
  toggleCleanView(force?: boolean): void;
  setChromePart(part: ChromePartName, visible: boolean): Promise<void>;
  getViewState(): AppViewState;
  applyAllSettings(settings: AppSettings): void;
  /**
   * Applies the document style to the editor surface (`#write[data-doc-style]`): the front
   * matter `style:` of `markdown` (the active document) wins over the app setting.
   */
  syncDocStyle(markdown?: string): void;
  reloadTabFromDiskRef: { current: ((tab: EditorTab) => Promise<void>) | null };
  restoreSettings(): void;
  installModeBadges(): void;
  installUserThemes(): void;
}

/** Draft recovery, the close guard and the UI-language reload (app/drafts.ts). */
export interface DraftsApi {
  scheduleDraftPersist(): void;
  reloadForLocale(nextLocale?: Locale): Promise<void>;
  installDraftBanner(): void;
  installCloseGuard(): void;
  installLocaleReload(): void;
}

/** Settings modal (app/settingsModal.ts). */
export interface SettingsModalApi {
  openSettingsModal(): Promise<void>;
  openSettingsPane(pane: string): Promise<void>;
  install(): void;
}

/** Toolbar buttons and the help menu (app/toolbar.ts). */
export interface ToolbarApi {
  openGuide(guideId: HelpGuideId): void;
  closeHelpMenu(): void;
  insertImageViaDialog(): Promise<void>;
  install(): void;
}

/** Quick open modal (app/quickOpen.ts). */
export interface QuickOpenApi {
  openQuickOpenModal(): Promise<void>;
  install(): void;
}

/** Menu action dispatch from the main process (app/menuActions.ts). */
export interface MenuActionsApi {
  dispatchFormat(command: string): void;
  dispatchView(action: string): void;
  dispatchAction(action: string, arg?: unknown): Promise<void>;
  installMenuBindings(): void;
  installMenuAction(): void;
}

export interface AppContext {
  els: AppElements;
  initialDoc: InitialDocument;
  /** Tabs carried over a reload for a UI language change (see reloadForLocale). */
  reloadSession: ReloadSessionSnapshot | null;
  makeId(): string;

  tabs: EditorTab[];
  closedTabs: ClosedTabRecord[];
  activeTabId: string;

  isSourceMode: boolean;
  sourceCm: CMView | null;

  currentFolderRoot: string | null;
  currentTree: FileTreeNode[];
  fileViewMode: FileViewMode;
  fileSortMode: FileSortMode;
  fileSortOpts: Required<FileSortOptions>;

  focusMode: boolean;
  typewriterMode: boolean;
  readOnlyMode: boolean;
  sidebarVisible: boolean;
  /** View → Clean View: toolbar, tab bar, status bar, sidebar and window menu bar hidden. */
  cleanView: boolean;
  currentSettings: AppSettings;
  recentFilePaths: string[];

  /** Created in bootstrap() after the feature modules (their functions read it at call time). */
  editor: MarkdownEditorController;
  shortcutController: ShortcutController;

  tabsApi: TabsApi;
  source: SourceModeApi;
  status: StatusBarApi;
  outline: OutlineApi;
  find: FindBarApi;
  sidebar: SidebarApi;
  view: ViewApi;
  drafts: DraftsApi;
  settingsUi: SettingsModalApi;
  toolbar: ToolbarApi;
  quickOpen: QuickOpenApi;
  actions: MenuActionsApi;
}
