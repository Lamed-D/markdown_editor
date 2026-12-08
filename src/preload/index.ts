/**
 * @fileoverview Electron preload bridge exposing typed file, folder, image, export/import,
 * settings (`conf.user.json`), Pandoc, and native menu IPC APIs to the renderer via `contextBridge`.
 */

import type { DocxExportOptions, ExportDoc, PdfExportOptions } from '../shared/exportModel';
import type { ExportProgressInfo } from '../main/export/progress';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { ContextMenuPayload, FileTreeNode, FolderSearchHit, PandocExportFormat } from '../main/index';
import type { HelpGuideId } from '../shared/helpGuides';
import type { AppSettings } from '../shared/settings';
import type { ShortcutEntry } from '../shared/shortcuts';

export type { ContextMenuPayload, ExportProgressInfo, FileTreeNode, FolderSearchHit, PandocExportFormat };

export interface ExportResult {
  filePath?: string;
  error?: string;
  cancelled?: boolean;
}

export interface OpenedFile {
  filePath: string;
  content: string;
  /** Detected (or explicitly requested) text encoding, e.g. `utf-8`, `euc-kr`. */
  encoding?: string;
}

/** UI state mirrored to the main process so native menu checkmarks stay in sync. */
export interface UiStateSync {
  sourceMode?: boolean;
  focusMode?: boolean;
  typewriterMode?: boolean;
  readOnly?: boolean;
  sidebarVisible?: boolean;
  statusBar?: boolean;
  toolbar?: boolean;
  tabBar?: boolean;
  cleanView?: boolean;
  lineEnding?: 'lf' | 'crlf';
  hasFile?: boolean;
}

export interface OpenedFolder {
  rootPath: string;
  tree: FileTreeNode[];
}

export interface EditorAPI {
  openFile: () => Promise<OpenedFile | null>;
  /**
   * Saves a document. `background` (autosave) never opens a dialog: it resolves to `null` when
   * the save would need one. The file keeps the encoding it was opened with; `encodingFallback`
   * is set when the text could not be represented in it and UTF-8 was written instead.
   */
  saveFile: (
    content: string,
    filePath?: string | null,
    saveAs?: boolean,
    background?: boolean
  ) => Promise<{ filePath: string; encoding?: string; encodingFallback?: boolean } | null>;
  setWindowContext: (title: string, filePath: string | null) => Promise<void>;
  pickImage: () => Promise<string | null>;
  resolveImageSrc: (rawSrc: string, rootUrl?: string | null, baseFilePath?: string | null) => Promise<string>;
  copyImageToFolder: (payload: {
    src?: string;
    dataUrl?: string;
    fileName?: string;
    targetFolder?: string;
  }) => Promise<{ src: string; absPath: string } | null>;
  uploadImage: (payload: {
    src?: string;
    dataUrl?: string;
    fileName?: string;
  }) => Promise<{ url?: string; error?: string }>;
  revealImage: (rawSrc: string) => Promise<void>;
  openFolder: () => Promise<OpenedFolder | null>;
  refreshFolder: (rootPath: string) => Promise<FileTreeNode[]>;
  listFolderFiles: (rootPath: string) => Promise<string[]>;
  readFolderFile: (filePath: string) => Promise<OpenedFile>;
  createFolderFile: (dirPath: string, fileName: string) => Promise<OpenedFile | { error: string }>;
  searchFolder: (
    rootPath: string,
    query: string,
    caseSensitive?: boolean,
    regex?: boolean
  ) => Promise<FolderSearchHit[]>;
  revealInFolder: (targetPath: string) => Promise<void>;
  /**
   * Resolves to null when the save dialog is cancelled and to `{ cancelled }` when the export is;
   * `error` is set (and already shown to the user) on failure.
   */
  exportHtml: (title: string, html: string) => Promise<ExportResult | null>;
  /** `html` is the standalone export document; without it the window itself is printed (older callers). */
  /** `documentTitle`: shown in the page footer instead of the file name (study style). */
  exportPdf: (
    title: string,
    html?: string,
    options?: PdfExportOptions,
    documentTitle?: string
  ) => Promise<ExportResult | null>;
  exportDocx: (title: string, doc: ExportDoc, options: DocxExportOptions) => Promise<ExportResult | null>;
  checkPandoc: () => Promise<{ available: boolean; version?: string }>;
  exportPandoc: (title: string, markdown: string, format: PandocExportFormat) => Promise<ExportResult | null>;
  importPandoc: () => Promise<OpenedFile | null>;
  /** Stops the running export of this window at its next step. */
  cancelExport: () => Promise<boolean>;
  /** Opens a file this session exported. */
  openExported: (filePath: string) => Promise<boolean>;
  onExportProgress: (cb: (info: ExportProgressInfo) => void) => void;
  getSettings: () => Promise<AppSettings>;
  saveSettings: (next: Partial<AppSettings>) => Promise<AppSettings>;
  openSettingsFile: () => Promise<string>;
  openHelpGuide: (guideId: HelpGuideId) => Promise<void>;
  showAbout: () => Promise<void>;
  onMenuNew: (cb: () => void) => void;
  onMenuNewTab: (cb: () => void) => void;
  onMenuCloseTab: (cb: () => void) => void;
  onMenuOpened: (cb: (file: OpenedFile) => void) => void;
  onMenuFolderOpened: (cb: (folder: OpenedFolder) => void) => void;
  onMenuRequestSave: (cb: (saveAs: boolean) => void) => void;
  onMenuToggleSource: (cb: () => void) => void;
  onMenuFormat: (cb: (command: string) => void) => void;
  onMenuFind: (cb: (replaceMode: boolean) => void) => void;
  onMenuViewAction: (cb: (action: string) => void) => void;
  onMenuSetTheme: (cb: (theme: string) => void) => void;
  onMenuExport: (cb: (kind: 'html' | 'pdf' | PandocExportFormat) => void) => void;
  onMenuInsertImage: (cb: () => void) => void;
  onMenuQuickOpen: (cb: () => void) => void;
  onMenuOpenSettings: (cb: () => void) => void;
  onMenuSettingsUpdated: (cb: (settings: AppSettings) => void) => void;
  // ---- Extended additions ----
  readFile: (filePath: string, encoding?: string | null) => Promise<OpenedFile | { error: string }>;
  renameFile: (filePath: string, newName: string) => Promise<{ filePath?: string; error?: string }>;
  moveFile: (filePath: string) => Promise<{ filePath?: string; error?: string } | null>;
  statFile: (filePath: string) => Promise<{ size: number; created: number; modified: number } | null>;
  watchFiles: (paths: string[]) => Promise<void>;
  /** Watches the open folder (or stops, with null) so the tree follows outside changes. */
  watchFolder: (rootPath: string | null) => Promise<void>;
  writeClipboard: (text: string) => Promise<void>;
  readClipboardText: () => Promise<string>;
  showMessage: (payload: {
    title: string;
    message: string;
    detail?: string;
    type?: 'info' | 'warning';
  }) => Promise<void>;
  syncUiState: (state: UiStateSync) => Promise<void>;
  rendererReady: () => Promise<void>;
  askUnsaved: (names: string[]) => Promise<'save' | 'discard' | 'cancel'>;
  confirmClose: () => Promise<void>;
  cancelClose: () => Promise<void>;
  newWindow: () => Promise<void>;
  listUserThemes: () => Promise<string[]>;
  listRecentFolders: () => Promise<string[]>;
  /** Every customizable menu command with its default and current shortcut. */
  listShortcuts: () => Promise<ShortcutEntry[]>;
  openFolderPath: (dirPath: string) => Promise<OpenedFolder | null>;
  readUserTheme: (name: string) => Promise<string | null>;
  onMenuAction: (cb: (action: string, arg?: unknown) => void) => void;
  onQueryClose: (cb: () => void) => void;
  onFileChangedOnDisk: (cb: (info: { filePath: string; deleted: boolean }) => void) => void;
  onFolderChangedOnDisk: (cb: (info: { rootPath: string }) => void) => void;
  /**
   * Absolute path of a file dropped onto the window ('' when it has none, e.g. an image dragged
   * out of a web page). `File.path` no longer exists in Electron.
   */
  getPathForFile: (file: File) => string;
  /** Fired after the UI language changed; `locale` is the language the main process resolved ('ko' | 'en'). */
  onLocaleChanged: (cb: (locale?: string) => void) => () => void;
  // ---- Context menu (HTML menu drawn by the renderer) ----
  onContextMenu: (cb: (payload: ContextMenuPayload) => void) => void;
  nativeEdit: (cmd: 'cut' | 'copy' | 'paste' | 'delete' | 'selectAll') => Promise<void>;
  replaceMisspelling: (word: string) => Promise<void>;
  addWordToDictionary: (word: string) => Promise<void>;
  /** Spellcheck dictionaries offered by the platform and in use (`osManaged` on macOS). */
  getSpellcheckLanguages: () => Promise<{ available: string[]; active: string[]; osManaged: boolean }>;
  copyImageAt: (x: number, y: number) => Promise<void>;
  trashPath: (targetPath: string) => Promise<{ ok?: boolean; cancelled?: boolean; error?: string }>;
  createFolder: (parentPath: string, name: string) => Promise<{ dirPath?: string; error?: string }>;
  renamePath: (filePath: string, newName: string) => Promise<{ filePath?: string; error?: string }>;
  duplicatePath: (filePath: string) => Promise<{ filePath?: string; error?: string }>;
  /** Moves a file or folder into `destDir` (sidebar drag and drop). */
  movePathInto: (srcPath: string, destDir: string) => Promise<{ filePath?: string; error?: string }>;
  // ---- Version history ----
  listHistory: (filePath: string) => Promise<Array<{ id: string; time: number; size: number }>>;
  readHistory: (filePath: string, id: string) => Promise<string | null>;
  openFileInNewWindow: (filePath: string) => Promise<void>;
  // ---- Image / graphic file actions ----
  moveImage: (src: string) => Promise<{ src?: string; absPath?: string; error?: string } | null>;
  saveImageAs: (src: string) => Promise<{ filePath?: string; error?: string } | null>;
  copyGraphicAsImage: (payload: GraphicExport) => Promise<{ ok?: boolean; error?: string }>;
  saveGraphicAs: (
    payload: GraphicExport & { defaultName?: string }
  ) => Promise<{ filePath?: string; error?: string } | null>;
}

/** A standalone SVG (diagram / math) with its CSS pixel size, for copy-as-image / save-as. */
export interface GraphicExport {
  svg: string;
  width: number;
  height: number;
  background?: string;
}

const api: EditorAPI = {
  openFile: () => ipcRenderer.invoke('file:open'),
  saveFile: (content: string, filePath = null, saveAs = false, background = false) =>
    ipcRenderer.invoke('file:save', { content, filePath, saveAs, background }),
  setWindowContext: (title: string, filePath: string | null) =>
    ipcRenderer.invoke('file:setWindowContext', { title, filePath }),
  pickImage: () => ipcRenderer.invoke('file:pickImage'),
  resolveImageSrc: (rawSrc: string, rootUrl = null, baseFilePath = null) =>
    ipcRenderer.invoke('file:resolveImageSrc', rawSrc, rootUrl, baseFilePath),
  copyImageToFolder: (payload) => ipcRenderer.invoke('image:copyToFolder', payload),
  uploadImage: (payload) => ipcRenderer.invoke('image:upload', payload),
  revealImage: (rawSrc: string) => ipcRenderer.invoke('image:reveal', rawSrc),
  openFolder: () => ipcRenderer.invoke('folder:open'),
  refreshFolder: (rootPath: string) => ipcRenderer.invoke('folder:refresh', rootPath),
  listFolderFiles: (rootPath: string) => ipcRenderer.invoke('folder:listFiles', rootPath),
  readFolderFile: (filePath: string) => ipcRenderer.invoke('folder:readFile', filePath),
  createFolderFile: (dirPath: string, fileName: string) =>
    ipcRenderer.invoke('folder:createFile', { dirPath, fileName }),
  searchFolder: (rootPath: string, query: string, caseSensitive = false, regex = false) =>
    ipcRenderer.invoke('folder:search', { rootPath, query, caseSensitive, regex }),
  revealInFolder: (targetPath: string) => ipcRenderer.invoke('folder:reveal', targetPath),
  exportHtml: (title: string, html: string) => ipcRenderer.invoke('export:html', { title, html }),
  exportPdf: (title: string, html?: string, options?: PdfExportOptions, documentTitle?: string) =>
    ipcRenderer.invoke('export:pdf', { title, html, options, documentTitle }),
  exportDocx: (title: string, doc: ExportDoc, options: DocxExportOptions) =>
    ipcRenderer.invoke('export:docx', { title, doc, options }),
  checkPandoc: () => ipcRenderer.invoke('pandoc:check'),
  exportPandoc: (title: string, markdown: string, format: PandocExportFormat) =>
    ipcRenderer.invoke('export:pandoc', { title, markdown, format }),
  importPandoc: () => ipcRenderer.invoke('import:pandoc'),
  cancelExport: () => ipcRenderer.invoke('export:cancel'),
  openExported: (filePath: string) => ipcRenderer.invoke('export:open', filePath),
  onExportProgress: (cb) => {
    ipcRenderer.on('export:progress', (_e, info: ExportProgressInfo) => cb(info));
  },
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (next) => ipcRenderer.invoke('settings:save', next),
  openSettingsFile: () => ipcRenderer.invoke('settings:openFile'),
  openHelpGuide: (guideId: HelpGuideId) => ipcRenderer.invoke('help:openGuide', guideId),
  showAbout: () => ipcRenderer.invoke('help:showAbout'),
  onMenuNew: (cb) => {
    ipcRenderer.on('menu:new', () => cb());
  },
  onMenuNewTab: (cb) => {
    ipcRenderer.on('menu:newTab', () => cb());
  },
  onMenuCloseTab: (cb) => {
    ipcRenderer.on('menu:closeTab', () => cb());
  },
  onMenuOpened: (cb) => {
    ipcRenderer.on('menu:opened', (_e, file: OpenedFile) => cb(file));
  },
  onMenuFolderOpened: (cb) => {
    ipcRenderer.on('menu:folderOpened', (_e, folder: OpenedFolder) => cb(folder));
  },
  onMenuRequestSave: (cb) => {
    ipcRenderer.on('menu:requestSave', (_e, saveAs: boolean) => cb(saveAs));
  },
  onMenuToggleSource: (cb) => {
    ipcRenderer.on('menu:toggleSource', () => cb());
  },
  onMenuFormat: (cb) => {
    ipcRenderer.on('menu:format', (_e, command: string) => cb(command));
  },
  onMenuFind: (cb) => {
    ipcRenderer.on('menu:find', (_e, replaceMode: boolean) => cb(replaceMode));
  },
  onMenuViewAction: (cb) => {
    ipcRenderer.on('menu:viewAction', (_e, action: string) => cb(action));
  },
  onMenuSetTheme: (cb) => {
    ipcRenderer.on('menu:setTheme', (_e, theme: string) => cb(theme));
  },
  onMenuExport: (cb) => {
    ipcRenderer.on('menu:export', (_e, kind: 'html' | 'pdf' | PandocExportFormat) => cb(kind));
  },
  onMenuInsertImage: (cb) => {
    ipcRenderer.on('menu:insertImage', () => cb());
  },
  onMenuQuickOpen: (cb) => {
    ipcRenderer.on('menu:quickOpen', () => cb());
  },
  onMenuOpenSettings: (cb) => {
    ipcRenderer.on('menu:openSettings', () => cb());
  },
  onMenuSettingsUpdated: (cb) => {
    ipcRenderer.on('menu:settingsUpdated', (_e, settings: AppSettings) => cb(settings));
  },
  readFile: (filePath, encoding = null) => ipcRenderer.invoke('file:read', { filePath, encoding }),
  renameFile: (filePath, newName) => ipcRenderer.invoke('file:rename', { filePath, newName }),
  moveFile: (filePath) => ipcRenderer.invoke('file:moveTo', { filePath }),
  statFile: (filePath) => ipcRenderer.invoke('file:stat', filePath),
  watchFiles: (paths) => ipcRenderer.invoke('files:watch', paths),
  watchFolder: (rootPath) => ipcRenderer.invoke('folder:watch', rootPath),
  writeClipboard: (text) => ipcRenderer.invoke('clipboard:write', { text }),
  readClipboardText: () => ipcRenderer.invoke('clipboard:readText'),
  showMessage: (payload) => ipcRenderer.invoke('dialog:message', payload),
  syncUiState: (state) => ipcRenderer.invoke('state:sync', state),
  rendererReady: () => ipcRenderer.invoke('app:rendererReady'),
  askUnsaved: (names) => ipcRenderer.invoke('app:askUnsaved', names),
  confirmClose: () => ipcRenderer.invoke('app:closeConfirmed'),
  cancelClose: () => ipcRenderer.invoke('app:closeCancelled'),
  newWindow: () => ipcRenderer.invoke('app:newWindow'),
  listUserThemes: () => ipcRenderer.invoke('themes:list'),
  listRecentFolders: () => ipcRenderer.invoke('folders:recent'),
  listShortcuts: () => ipcRenderer.invoke('shortcuts:list'),
  openFolderPath: (dirPath) => ipcRenderer.invoke('folders:openPath', dirPath),
  readUserTheme: (name) => ipcRenderer.invoke('themes:read', name),
  onMenuAction: (cb) => {
    ipcRenderer.on('menu:action', (_e, action: string, arg?: unknown) => cb(action, arg));
  },
  onQueryClose: (cb) => {
    ipcRenderer.on('app:queryClose', () => cb());
  },
  onFileChangedOnDisk: (cb) => {
    ipcRenderer.on('file:changedOnDisk', (_e, info: { filePath: string; deleted: boolean }) => cb(info));
  },
  onFolderChangedOnDisk: (cb) => {
    ipcRenderer.on('folder:changedOnDisk', (_e, info: { rootPath: string }) => cb(info));
  },
  getPathForFile: (file) => {
    try {
      const filePath = webUtils.getPathForFile(file);
      // Only a file the user really dropped has a path: tell the main process, which lets a
      // dropped document be saved back without a confirmation (it ignores other file types)
      if (filePath) ipcRenderer.send('file:userDropped', filePath);
      return filePath;
    } catch {
      return '';
    }
  },
  onLocaleChanged: (cb) => {
    const listener = (_e: unknown, locale?: string): void => cb(locale);
    ipcRenderer.on('locale:changed', listener);
    return () => {
      ipcRenderer.removeListener('locale:changed', listener);
    };
  },
  onContextMenu: (cb) => {
    ipcRenderer.on('context:open', (_e, payload: ContextMenuPayload) => cb(payload));
  },
  nativeEdit: (cmd) => ipcRenderer.invoke('edit:native', cmd),
  replaceMisspelling: (word) => ipcRenderer.invoke('spell:replace', word),
  addWordToDictionary: (word) => ipcRenderer.invoke('spell:addWord', word),
  getSpellcheckLanguages: () => ipcRenderer.invoke('spell:languages'),
  copyImageAt: (x, y) => ipcRenderer.invoke('image:copyAt', { x, y }),
  trashPath: (targetPath) => ipcRenderer.invoke('fs:trash', targetPath),
  createFolder: (parentPath, name) => ipcRenderer.invoke('folder:createDir', { parentPath, name }),
  renamePath: (filePath, newName) => ipcRenderer.invoke('file:renamePath', { filePath, newName }),
  duplicatePath: (filePath) => ipcRenderer.invoke('file:duplicatePath', filePath),
  movePathInto: (srcPath, destDir) => ipcRenderer.invoke('file:movePathInto', { srcPath, destDir }),
  listHistory: (filePath) => ipcRenderer.invoke('history:list', filePath),
  readHistory: (filePath, id) => ipcRenderer.invoke('history:read', { filePath, id }),
  openFileInNewWindow: (filePath) => ipcRenderer.invoke('window:openFile', filePath),
  moveImage: (src) => ipcRenderer.invoke('image:moveTo', src),
  saveImageAs: (src) => ipcRenderer.invoke('image:saveAs', src),
  copyGraphicAsImage: (payload) => ipcRenderer.invoke('graphic:copyImage', payload),
  saveGraphicAs: (payload) => ipcRenderer.invoke('graphic:saveAs', payload)
};

contextBridge.exposeInMainWorld('editorAPI', api);
