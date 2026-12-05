/**
 * @fileoverview Electron main process managing BrowserWindows, localized (ko/en) native menus,
 * `conf.user.json` settings & shortcut overrides, Chromium Hunspell spellchecker,
 * file/folder tree IPC, image copy/upload via Node, HTML/PDF/Pandoc export & import,
 * and Help Guide windows.
 */

import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  dialog,
  ipcMain,
  Menu,
  net,
  protocol,
  session,
  shell,
  type IpcMainInvokeEvent
} from 'electron';
import { exec, execFile } from 'child_process';
import { existsSync, watch, type FSWatcher } from 'fs';
import { copyFile, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { promisify } from 'util';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'mdlocal',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  }
]);
import { DOCUMENT_EXTS } from '../shared/fileView';
import { getHelpGuide, HELP_GUIDE_ORDER, helpGuideCommandId, isHelpGuideId, type HelpGuideId } from '../shared/helpGuides';
import { getLocale, menuLabel, resolveLocale, setLocale, t, type Locale } from '../shared/i18n';
import {
  DEFAULT_SETTINGS,
  isSafeThemeName,
  mergeAppSettings,
  pickSpellcheckLanguages,
  pushRecentPath,
  THEME_LABELS,
  themeLabel,
  type AppSettings,
  type LineEnding,
  type ThemeId
} from '../shared/settings';
import { decodeTextBuffer, encodeText, hasByteOrderMark } from '../shared/textEncoding';
import { WindowDiskStates, type DiskState } from './diskState';
import { hashBytes, writeFileAtomic } from './fsSafe';
import { initLog, logError } from './log';
import {
  isInsideDir,
  isNetworkPath,
  isNetworkPathAllowed,
  isPlainFileName,
  normalizeFsPath,
  PathGrants,
  plainImageFileName,
  resolveImageCopyDir
} from './pathPolicy';
import { SettingsFile } from './settingsFile';
import { effectiveAccelerator, isValidAccelerator, type ShortcutEntry } from '../shared/shortcuts';

// Keep one settings folder (%APPDATA%\markdown-editor) for `npm run dev` and the packaged exe,
// whose product name ("MarkdownEditor") would otherwise select a different folder.
// `MD_EDITOR_USER_DATA` overrides it (used by automated checks so they never touch real settings).
app.setPath('userData', process.env['MD_EDITOR_USER_DATA'] || join(app.getPath('appData'), 'markdown-editor'));

initLog(join(app.getPath('userData'), 'logs'));
process.on('unhandledRejection', (reason) => logError('unhandledRejection', reason));
process.on('uncaughtException', (err) => {
  logError('uncaughtException', err);
  // Keep Electron's default behaviour of telling the user; the log keeps the full stack
  dialog.showErrorBox(app.getName(), err instanceof Error ? (err.stack ?? err.message) : String(err));
});

const execFileAsync = promisify(execFile);
const execAsync = promisify(exec);

export interface FileTreeNode {
  name: string;
  path: string;
  isDirectory: boolean;
  children?: FileTreeNode[];
  mtimeMs?: number;
  birthtimeMs?: number;
}

export interface FolderSearchHit {
  filePath: string;
  fileName: string;
  line: number;
  preview: string;
}

export type PandocExportFormat = 'docx' | 'epub' | 'latex' | 'rtf' | 'mediawiki' | 'odt';

let mainWindow: BrowserWindow | null = null;
const windowActivePaths = new Map<number, string | null>();
const helpWindows = new Map<HelpGuideId, BrowserWindow>();
let cachedSettings: AppSettings = mergeAppSettings(DEFAULT_SETTINGS);

const MARKDOWN_EXTS = DOCUMENT_EXTS;
const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', 'dist', 'out', '.vite']);

// ---------------------------------------------------------------------------
// IPC trust boundary
// ---------------------------------------------------------------------------
// Documents are untrusted input. Only the app's own page, in the top frame, may talk to the
// main process; an embedded frame or a window navigated elsewhere gets nothing.

function isTrustedSender(evt: Pick<IpcMainInvokeEvent, 'senderFrame' | 'sender'>): boolean {
  const frame = evt.senderFrame;
  if (!frame || frame !== evt.sender.mainFrame) return false;
  try {
    const url = new URL(frame.url);
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    if (devUrl) return url.origin === new URL(devUrl).origin;
    return (
      url.protocol === 'file:' &&
      normalizeFsPath(fileURLToPath(url)) === normalizeFsPath(join(__dirname, '../renderer/index.html'))
    );
  } catch {
    return false;
  }
}

/**
 * True when `target` is `source` under a name that differs only in letter case, on a file
 * system that treats both names as one file (Windows, default macOS). Such a rename must not
 * be refused as "already exists".
 */
async function isCaseOnlyRename(source: string, target: string): Promise<boolean> {
  if (source === target || source.toLowerCase() !== target.toLowerCase()) return false;
  try {
    const [a, b] = await Promise.all([stat(source, { bigint: true }), stat(target, { bigint: true })]);
    return a.ino === b.ino && a.dev === b.dev;
  } catch {
    return false;
  }
}

/** `ipcMain.handle` that rejects calls from anything but the app's own top-level page. */
function handleIpc(channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void {
  ipcMain.handle(channel, (evt, ...args) => {
    if (!isTrustedSender(evt)) throw new Error(`Blocked IPC "${channel}" from an untrusted frame`);
    return listener(evt, ...args);
  });
}

// Paths a window may write without asking: files the user picked in a dialog or opened from
// the OS, recent files, and anything inside a folder the user opened. Everything else needs a
// native confirmation, so page content can never write to a path the user has not seen.
// A path only gets onto these lists through a user action (a native dialog, a drop, the OS, a
// confirmation); a path that merely arrives over IPC from the page never does.
const pathGrants = new PathGrants();

function grantWritePath(win: BrowserWindow | null | undefined, filePath: string): void {
  if (win) pathGrants.grantFile(win.id, filePath);
}

function grantFolder(win: BrowserWindow | null | undefined, dirPath: string): void {
  if (win) pathGrants.grantFolder(win.id, dirPath);
}

function isKnownFolder(win: BrowserWindow, dirPath: string): boolean {
  if (pathGrants.hasFolder(win.id, dirPath)) return true;
  const key = normalizeFsPath(dirPath);
  return recentFolders.some((root) => normalizeFsPath(root) === key);
}

function mayWriteWithoutAsking(win: BrowserWindow, filePath: string): boolean {
  if (pathGrants.isGranted(win.id, filePath)) return true;
  const key = normalizeFsPath(filePath);
  if (recentFiles.some((p) => normalizeFsPath(p) === key)) return true;
  return recentFolders.some((root) => isInsideDir(key, root));
}

async function confirmUnknownWrite(win: BrowserWindow, filePath: string): Promise<boolean> {
  const res = await dialog.showMessageBox(win, {
    type: 'warning',
    title: t('file.confirmWriteTitle'),
    message: t('file.confirmWrite', { path: filePath }),
    detail: t('file.confirmWriteDetail'),
    buttons: [t('file.confirmWriteSave'), t('dialog.cancel')],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  });
  return res.response === 0;
}

/**
 * Gate for IPC calls that create, rename or copy at a path the page supplied: allowed inside
 * what the window already may write, otherwise only after the user confirms the exact path.
 */
async function allowPathChange(win: BrowserWindow | null, targetPath: string): Promise<boolean> {
  if (!win || typeof targetPath !== 'string' || !isAbsolute(targetPath)) return false;
  if (mayWriteWithoutAsking(win, targetPath)) return true;
  const res = await dialog.showMessageBox(win, {
    type: 'warning',
    title: t('file.confirmChangeTitle'),
    message: t('file.confirmChange', { path: targetPath }),
    detail: t('file.confirmChangeDetail'),
    buttons: [t('file.confirmChangeContinue'), t('dialog.cancel')],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  });
  return res.response === 0;
}

/** Settings that name a program to run: a change must be confirmed in a native dialog. */
const COMMAND_SETTING_KEYS = ['imageUploadCommand', 'pandocPath'] as const;

async function confirmCommandSettings(
  win: BrowserWindow | null,
  next: Partial<AppSettings>
): Promise<Partial<AppSettings>> {
  const changed = COMMAND_SETTING_KEYS.filter((key) => {
    const value = next[key];
    return typeof value === 'string' && value.trim() !== '' && value.trim() !== cachedSettings[key].trim();
  });
  if (changed.length === 0) return next;
  const options = {
    type: 'warning' as const,
    title: t('settings.confirmCommandTitle'),
    message: t('settings.confirmCommand'),
    detail: changed.map((key) => `${key}: ${String(next[key]).trim()}`).join('\n'),
    buttons: [t('settings.confirmCommandAllow'), t('dialog.cancel')],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  };
  const res = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
  if (res.response === 0) return next;
  const kept = { ...next };
  for (const key of changed) delete kept[key];
  return kept;
}

function getSettingsPath(): string {
  return join(app.getPath('userData'), 'conf.user.json');
}

const settingsFile = new SettingsFile(getSettingsPath, logError);

async function loadUserSettings(): Promise<AppSettings> {
  cachedSettings = await settingsFile.load();
  return cachedSettings;
}

function warnAboutSettingsBackup(): void {
  if (!settingsFile.backupPath) return;
  const backup = settingsFile.backupPath;
  settingsFile.backupPath = null;
  void dialog.showMessageBox({
    type: 'warning',
    title: t('settings.corruptTitle'),
    message: t('settings.corrupt'),
    detail: t('settings.corruptDetail', { path: backup }),
    buttons: [t('dialog.ok')]
  });
}

async function saveUserSettings(next: Partial<AppSettings>): Promise<AppSettings> {
  if (next.keyBinding) {
    next = {
      ...next,
      keyBinding: Object.fromEntries(
        Object.entries(next.keyBinding).filter(([, v]) => v === '' || isValidAccelerator(String(v)))
      )
    };
  }
  // Not written while conf.user.json exists but cannot be read (see SettingsFile.save)
  cachedSettings = (await settingsFile.save(cachedSettings, next)).settings;
  warnAboutSettingsBackup();
  applySpellcheckerStateToAllWindows();
  const prevLocale = getLocale();
  const prevAppTitle = t('app.title');
  const nextLocale = resolveSettingsLocale();
  if (nextLocale !== prevLocale) setLocale(nextLocale);
  buildMenu();
  if (nextLocale !== prevLocale) notifyLocaleChanged(prevAppTitle);
  return cachedSettings;
}

/** UI language for the current settings (`auto` follows the OS display language). */
function resolveSettingsLocale(): Locale {
  return resolveLocale(cachedSettings.language, app.getPreferredSystemLanguages());
}

/** Window title in the current UI language: "<name> - Markdown Editor", or the app name alone. */
function windowTitle(name?: string | null): string {
  return name ? t('app.windowTitle', { name }) : t('app.title');
}

/**
 * After a UI language switch: retitle windows (help guides get their translated title; other
 * windows swap the app-name suffix until the renderer reports its title again) and tell every
 * renderer to reload its UI strings.
 */
function notifyLocaleChanged(prevAppTitle: string): void {
  const guideByWindow = new Map<number, HelpGuideId>();
  for (const [id, w] of helpWindows) if (!w.isDestroyed()) guideByWindow.set(w.id, id);
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    const guideId = guideByWindow.get(win.id);
    if (guideId) {
      win.setTitle(windowTitle(getHelpGuide(guideId).title));
    } else {
      const title = win.getTitle();
      const suffix = ` - ${prevAppTitle}`;
      if (title === prevAppTitle) win.setTitle(windowTitle());
      else if (title.endsWith(suffix)) win.setTitle(windowTitle(title.slice(0, -suffix.length)));
    }
    applyTaskbarIdentity(win);
    win.webContents.send('locale:changed', getLocale());
  }
}

function applySpellcheckerState(win: BrowserWindow): void {
  try {
    const ses = win.webContents.session;
    ses.setSpellCheckerEnabled(cachedSettings.spellcheckEnabled);
    // macOS always uses the OS spellchecker, which picks languages by itself.
    if (process.platform === 'darwin') return;
    const languages = pickSpellcheckLanguages(cachedSettings.spellcheckLanguages, ses.availableSpellCheckerLanguages);
    if (languages.length > 0) ses.setSpellCheckerLanguages(languages);
  } catch {
    // Ignore if dictionary unavailable in test/headless environment
  }
}

function applySpellcheckerStateToAllWindows(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      applySpellcheckerState(win);
    }
  }
}

function getTargetWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? mainWindow;
}

/**
 * App icon for windows and the taskbar. On Windows the multi-size .ico is preferred (crisp at
 * every taskbar / Alt+Tab size); the packaged app ships it next to icon.png in resources/.
 */
function getAppIconPath(): string | undefined {
  const names = process.platform === 'win32' ? ['icon.ico', 'icon.png'] : ['icon.png'];
  const candidates = names.flatMap((name) => [
    join(process.resourcesPath ?? '', name),
    join(app.getAppPath(), 'build', name)
  ]);
  return candidates.find((p) => existsSync(p));
}

/**
 * Windows taskbar identity. Must match electron-builder's `appId` so the installed app's
 * shortcuts, taskbar pins and notifications group under this app (not "Electron"). A dev run
 * (`electron .`) uses its own id so it never merges with an installed copy.
 */
const APP_USER_MODEL_ID = app.isPackaged ? 'io.github.markdown-editor' : 'io.github.markdown-editor.dev';
if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID);

/**
 * Sets the taskbar icon, name and relaunch command of a window on Windows. Without this the
 * taskbar button's menu (right-click / pin) shows electron.exe's default icon and "Electron",
 * which is what a development run always showed.
 */
function applyTaskbarIdentity(win: BrowserWindow): void {
  if (process.platform !== 'win32') return;
  const icon = getAppIconPath();
  const quote = (s: string) => `"${s.replace(/"/g, '')}"`;
  const relaunchCommand = app.isPackaged
    ? quote(process.execPath)
    : `${quote(process.execPath)} ${quote(app.getAppPath())}`;
  try {
    win.setAppDetails({
      appId: APP_USER_MODEL_ID,
      ...(icon ? { appIconPath: icon, appIconIndex: 0 } : {}),
      relaunchCommand,
      relaunchDisplayName: t('app.title')
    });
  } catch {
    // Not supported on this Windows build: the default taskbar behaviour is kept
  }
}

/** Payload forwarded to the renderer, which draws its own HTML context menu. */
export interface ContextMenuPayload {
  x: number;
  y: number;
  isEditable: boolean;
  selectionText: string;
  misspelledWord: string;
  dictionarySuggestions: string[];
  linkURL: string;
  srcURL: string;
  mediaType: string;
}

function toContextPayload(params: Electron.ContextMenuParams): ContextMenuPayload {
  return {
    x: params.x,
    y: params.y,
    isEditable: params.isEditable,
    selectionText: params.selectionText ?? '',
    misspelledWord: params.misspelledWord ?? '',
    dictionarySuggestions: (params.dictionarySuggestions ?? []).slice(0, 6),
    linkURL: params.linkURL ?? '',
    srcURL: params.srcURL ?? '',
    mediaType: params.mediaType ?? 'none'
  };
}

function createWindow(
  guideId?: HelpGuideId,
  opts?: { blank?: boolean; filePath?: string; untrusted?: boolean }
): BrowserWindow {
  const guide = guideId ? getHelpGuide(guideId) : undefined;
  const icon = getAppIconPath();
  const win = new BrowserWindow({
    width: guide ? 960 : 1240,
    height: guide ? 740 : 820,
    minWidth: 680,
    minHeight: 500,
    show: false,
    title: windowTitle(guide?.title),
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true
    }
  });
  win.once('ready-to-show', () => win.show());
  applyTaskbarIdentity(win);

  windowActivePaths.set(win.id, null);
  windowUiStates.set(win.id, {
    ...DEFAULT_UI_STATE,
    statusBar: cachedSettings.showStatusBar,
    toolbar: cachedSettings.showToolbar,
    tabBar: cachedSettings.showTabBar,
    lineEnding: cachedSettings.defaultLineEnding
  });
  applySpellcheckerState(win);
  if (!guideId) installCloseGuard(win);

  // The renderer draws a context-aware HTML menu (no native menu, no "Inspect Element").
  win.webContents.on('context-menu', (_evt, params) => {
    win.webContents.send('context:open', toContextPayload(params));
  });

  // Links clicked inside the document must never navigate the app window away
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    if (devUrl && url.startsWith(devUrl)) return;
    event.preventDefault();
    if (/^(https?:|mailto:)/i.test(url)) void shell.openExternal(url);
  });

  const query: Record<string, string> = { lang: getLocale() };
  if (guideId) query.guide = guideId;
  if (opts?.blank || opts?.filePath) query.blank = '1';

  if (process.env['ELECTRON_RENDERER_URL']) {
    const baseUrl = process.env['ELECTRON_RENDERER_URL'];
    const qs = new URLSearchParams(query).toString();
    void win.loadURL(qs ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}${qs}` : baseUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), { query });
  }

  if (opts?.filePath) {
    const filePath = opts.filePath;
    const trusted = !opts.untrusted;
    win.webContents.once('did-finish-load', () => void openPathInWindow(win, filePath, null, trusted));
  }

  win.on('focus', () => buildMenu());

  win.on('closed', () => {
    windowActivePaths.delete(win.id);
    windowUiStates.delete(win.id);
    pathGrants.dropWindow(win.id);
    diskStates.dropWindow(win.id);
    closeAllowed.delete(win.id);
    rendererReady.delete(win.id);
    disposeWindowWatchers(win.id);
    if (guideId && helpWindows.get(guideId) === win) {
      helpWindows.delete(guideId);
    }
    if (mainWindow === win) {
      mainWindow = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w !== win) ?? null;
    }
    // The close guard cancelled the quit to ask about unsaved work: resume it. This continues
    // through the remaining windows (each asks in turn) and, once the last one is gone, ends
    // the app, which on macOS does not happen by itself when the last window closes.
    if (isQuitting) setTimeout(() => app.quit(), 0);
  });

  if (!mainWindow && !guideId) {
    mainWindow = win;
  }

  return win;
}

function openHelpGuideWindow(guideId: HelpGuideId): void {
  const existing = helpWindows.get(guideId);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return;
  }
  const win = createWindow(guideId);
  helpWindows.set(guideId, win);
}

function showAboutDialog(): void {
  const target = getTargetWindow();
  const options: Electron.MessageBoxOptions = {
    type: 'info',
    title: t('about.title'),
    message: t('about.message'),
    detail:
      t('about.version', {
        version: app.getVersion(),
        electron: process.versions.electron,
        chrome: process.versions.chrome
      }) +
      '\n' +
      t('about.detail'),
    buttons: [t('dialog.ok')]
  };
  if (target) {
    void dialog.showMessageBox(target, options);
  } else {
    void dialog.showMessageBox(options);
  }
}

function sendMenuAction(channel: string, ...args: unknown[]): void {
  getTargetWindow()?.webContents.send(channel, ...args);
}

/** Built-in accelerator per menu label, recorded while the menu template is built. */
const defaultAccelerators = new Map<string, string>();

/** Every customizable menu command of the current application menu (for the shortcut editor). */
let shortcutCatalog: ShortcutEntry[] = [];

/**
 * Accelerator for a menu label: the user's `keyBinding` override if present ('' removes it),
 * otherwise the built-in default. Invalid overrides fall back to the default.
 */
function resolveAcc(label: string, defaultAcc?: string): string | undefined {
  if (!defaultAccelerators.has(label)) defaultAccelerators.set(label, defaultAcc ?? '');
  const acc = effectiveAccelerator(label, defaultAccelerators.get(label) ?? defaultAcc ?? '', cachedSettings.keyBinding);
  return acc || undefined;
}

/** Submenus whose items are data (file paths, user themes), not commands. */
const NON_COMMAND_SUBMENUS = new Set(['최근 파일 열기', '인코딩 지정하여 다시 열기']);

/**
 * Applies user shortcuts to EVERY command in the template (not only items built with `withAcc`)
 * and records the catalog shown in Settings → 단축키.
 */
function applyCustomAccelerators(items: Electron.MenuItemConstructorOptions[], path: string[]): void {
  for (const item of items) {
    if (item.type === 'separator' || !item.label) continue;
    if (Array.isArray(item.submenu)) {
      if (!NON_COMMAND_SUBMENUS.has(item.label)) {
        applyCustomAccelerators(item.submenu as Electron.MenuItemConstructorOptions[], [...path, displayLabel(item)]);
      }
      continue;
    }
    if (!item.click && !item.role) continue;
    const label = item.label;
    const def = defaultAccelerators.has(label)
      ? (defaultAccelerators.get(label) ?? '')
      : typeof item.accelerator === 'string'
        ? item.accelerator
        : '';
    if (!defaultAccelerators.has(label)) defaultAccelerators.set(label, def);
    const acc = effectiveAccelerator(label, def, cachedSettings.keyBinding);
    if (acc) {
      item.accelerator = acc;
      // A user-assigned key must really trigger the item (some defaults are display-only hints)
      if (acc !== def) item.registerAccelerator = true;
    } else {
      delete item.accelerator;
    }
    if (!shortcutCatalog.some((e) => e.label === label)) {
      const display = displayLabel(item);
      shortcutCatalog.push({ label, display, path: [...path, display].join(' › '), defaultAcc: def, acc });
    }
  }
}

/**
 * Display text for menu items whose label is a data-derived id (e.g. themes), set while the
 * template is built. Everything else is translated from its Korean id by `menuLabel`.
 */
const menuDisplayOverrides = new WeakMap<Electron.MenuItemConstructorOptions, string>();

function displayLabel(item: Electron.MenuItemConstructorOptions): string {
  return menuDisplayOverrides.get(item) ?? menuLabel(item.label ?? '');
}

/**
 * Final pass after shortcuts are applied: replaces each Korean label id with its display text
 * in the current UI language. Unmapped labels (file paths, encodings) stay as they are.
 */
function translateMenuLabels(items: Electron.MenuItemConstructorOptions[]): void {
  for (const item of items) {
    if (item.type === 'separator') continue;
    if (item.label) item.label = displayLabel(item);
    if (Array.isArray(item.submenu)) translateMenuLabels(item.submenu as Electron.MenuItemConstructorOptions[]);
  }
}

function withAcc(
  label: string,
  defaultAcc: string | undefined,
  opts: Omit<Electron.MenuItemConstructorOptions, 'label' | 'accelerator'>
): Electron.MenuItemConstructorOptions {
  const acc = resolveAcc(label, defaultAcc);
  return {
    label,
    ...(acc ? { accelerator: acc } : {}),
    ...opts
  };
}

/** Registers the display text of a menu item whose label is a data-derived id. */
function withDisplay(
  item: Electron.MenuItemConstructorOptions,
  display: string
): Electron.MenuItemConstructorOptions {
  menuDisplayOverrides.set(item, display);
  return item;
}

async function scanDirectoryTree(dirPath: string, depth = 0, counter = { count: 0 }): Promise<FileTreeNode[]> {
  if (depth > 5 || counter.count > 800) return [];
  let entries;
  try {
    entries = await readdir(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }

  entries.sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
    return a.name.localeCompare(b.name, 'ko');
  });

  const nodes: FileTreeNode[] = [];
  for (const entry of entries) {
    if (counter.count > 800) break;
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      counter.count++;
      const children = await scanDirectoryTree(fullPath, depth + 1, counter);
      // Folder times follow their newest document so time-sorted views surface active folders
      const newest = children.reduce((m, c) => Math.max(m, c.mtimeMs ?? 0), 0);
      const created = children.reduce((m, c) => Math.max(m, c.birthtimeMs ?? 0), 0);
      nodes.push({ name: entry.name, path: fullPath, isDirectory: true, children, mtimeMs: newest, birthtimeMs: created });
    } else if (MARKDOWN_EXTS.has(extname(entry.name).toLowerCase())) {
      counter.count++;
      let times: { mtimeMs?: number; birthtimeMs?: number } = {};
      try {
        const st = await stat(fullPath);
        times = { mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs };
      } catch {
        // Unreadable entry: keep without timestamps
      }
      nodes.push({ name: entry.name, path: fullPath, isDirectory: false, ...times });
    }
  }
  return nodes;
}

async function collectMarkdownFiles(dirPath: string, out: string[], depth = 0): Promise<void> {
  if (depth > 5 || out.length > 500) return;
  let entries;
  try {
    entries = await readdir(dirPath, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length > 500) break;
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      await collectMarkdownFiles(fullPath, out, depth + 1);
    } else if (MARKDOWN_EXTS.has(extname(entry.name).toLowerCase())) {
      out.push(fullPath);
    }
  }
}

// ---------------------------------------------------------------------------
// Text decoding 
// ---------------------------------------------------------------------------

async function readTextFile(filePath: string, encoding?: string | null): Promise<{ text: string; encoding: string }> {
  const buf = await readFile(filePath);
  return decodeTextBuffer(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), encoding);
}

const diskStates = new WindowDiskStates();

/** Current state of a file on disk, or null when it is missing or cannot be read. */
async function readDiskState(filePath: string): Promise<DiskState | null> {
  try {
    const buf = await readFile(filePath);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    const st = await stat(filePath);
    return {
      mtimeMs: st.mtimeMs,
      size: st.size,
      hash: hashBytes(bytes),
      encoding: decodeTextBuffer(bytes).encoding,
      bom: hasByteOrderMark(bytes)
    };
  } catch {
    return null;
  }
}

/**
 * Reads a file that is being opened in a tab of window `winId` (as opposed to searched) and
 * remembers its state for that window.
 */
async function readDocument(
  winId: number | null | undefined,
  filePath: string,
  encoding?: string | null
): Promise<{ text: string; encoding: string }> {
  const buf = await readFile(filePath);
  const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  const decoded = decodeTextBuffer(bytes, encoding);
  if (winId == null) return decoded;
  try {
    const st = await stat(filePath);
    diskStates.set(winId, filePath, {
      mtimeMs: st.mtimeMs,
      size: st.size,
      hash: hashBytes(bytes),
      encoding: decoded.encoding,
      bom: hasByteOrderMark(bytes)
    });
  } catch (err) {
    logError('readDocument:stat', err);
  }
  return decoded;
}

/** True when the file on disk no longer holds what the app last read or wrote. */
async function changedOnDiskSince(filePath: string, known: DiskState): Promise<boolean> {
  try {
    const st = await stat(filePath);
    if (st.mtimeMs === known.mtimeMs && st.size === known.size) return false;
    // Sync tools touch timestamps without changing content: compare the bytes before asking
    return hashBytes(await readFile(filePath)) !== known.hash;
  } catch {
    // Deleted or unreadable: saving recreates it, nothing to overwrite
    return false;
  }
}

// ---------------------------------------------------------------------------
// Recent files 
// ---------------------------------------------------------------------------

let recentFiles: string[] = [];

function getRecentPath(): string {
  return join(app.getPath('userData'), 'recent.json');
}

async function loadRecentFiles(): Promise<void> {
  try {
    const raw = JSON.parse(await readFile(getRecentPath(), 'utf8')) as unknown;
    recentFiles = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string').slice(0, 20) : [];
  } catch {
    recentFiles = [];
  }
}

async function persistRecentFiles(): Promise<void> {
  try {
    await mkdir(dirname(getRecentPath()), { recursive: true });
    await writeFileAtomic(getRecentPath(), JSON.stringify(recentFiles, null, 2));
  } catch (err) {
    logError('recent:save', err);
  }
}

function noteRecentFile(filePath: string | null | undefined): void {
  if (!filePath) return;
  const next = pushRecentPath(recentFiles, filePath);
  if (next[0] === recentFiles[0] && next.length === recentFiles.length) return;
  recentFiles = next;
  try {
    app.addRecentDocument(filePath);
  } catch {
    // Not supported on this platform
  }
  void persistRecentFiles();
  buildMenu();
}

async function clearRecentFiles(): Promise<void> {
  recentFiles = [];
  try {
    app.clearRecentDocuments();
  } catch {
    // Not supported on this platform
  }
  await persistRecentFiles();
  buildMenu();
}

function showOpenError(win: BrowserWindow, filePath: string, err: unknown): Promise<Electron.MessageBoxReturnValue> {
  return dialog.showMessageBox(win, {
    type: 'warning',
    title: t('file.cannotOpenTitle'),
    message: t('file.cannotOpen', { path: filePath }),
    detail: err instanceof Error ? err.message : String(err),
    buttons: [t('dialog.ok')]
  });
}

/**
 * Opens `filePath` in a tab of `win`. `trusted` is false when the path came from the page
 * rather than from the user or the OS: the file is shown, but saving it asks first.
 */
async function openPathInWindow(
  win: BrowserWindow | null,
  filePath: string,
  encoding?: string | null,
  trusted = true
): Promise<void> {
  if (!win) {
    createWindow(undefined, { filePath, untrusted: !trusted });
    return;
  }
  try {
    const { text, encoding: used } = await readDocument(win.id, filePath, encoding);
    windowActivePaths.set(win.id, filePath);
    if (trusted) {
      grantWritePath(win, filePath);
      noteRecentFile(filePath);
    }
    win.webContents.send('menu:opened', { filePath, content: text, encoding: used });
  } catch (err) {
    // Only a file that is gone leaves the list; a locked file or an offline drive comes back
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      recentFiles = recentFiles.filter((p) => p !== filePath);
      void persistRecentFiles();
      buildMenu();
    } else {
      logError('file:open', err);
    }
    void showOpenError(win, filePath, err);
  }
}

// ---------------------------------------------------------------------------
// User themes 
// ---------------------------------------------------------------------------

let cachedUserThemes: string[] = [];

function getThemesDir(): string {
  return join(app.getPath('userData'), 'themes');
}

async function ensureThemesDir(): Promise<string> {
  const dir = getThemesDir();
  await mkdir(dir, { recursive: true });
  const readme = join(dir, 'README.txt');
  try {
    await stat(readme);
  } catch {
    await writeFile(
      readme,
      t('theme.readme').split('\n').join('\r\n'),
      'utf8'
    );
  }
  return dir;
}

async function refreshUserThemes(): Promise<string[]> {
  try {
    const entries = await readdir(getThemesDir(), { withFileTypes: true });
    cachedUserThemes = entries
      .filter((e) => e.isFile() && extname(e.name).toLowerCase() === '.css')
      .map((e) => basename(e.name, extname(e.name)))
      .filter(isSafeThemeName)
      .sort((a, b) => a.localeCompare(b, 'ko'));
  } catch {
    cachedUserThemes = [];
  }
  return cachedUserThemes;
}

// ---------------------------------------------------------------------------
// Bundled docs (CHANGELOG, docs/*.md) opened as read-only tabs
// ---------------------------------------------------------------------------

async function openBundledDoc(relPath: string, title: string): Promise<void> {
  const candidates = [
    join(process.resourcesPath ?? '', 'docs-bundle', relPath),
    join(app.getAppPath(), relPath),
    join(app.getAppPath(), '..', relPath)
  ];
  for (const candidate of candidates) {
    try {
      const content = await readFile(candidate, 'utf8');
      sendAction('openText', { title, content });
      return;
    } catch {
      // Try next location
    }
  }
  const target = getTargetWindow();
  if (target) {
    void dialog.showMessageBox(target, {
      type: 'info',
      title,
      message: t('file.notFound', { path: relPath }),
      buttons: [t('dialog.ok')]
    });
  }
}

// ---------------------------------------------------------------------------
// External file change detection 
// ---------------------------------------------------------------------------

const fileWatchers = new Map<number, Map<string, FSWatcher>>();
const changeTimers = new Map<string, NodeJS.Timeout>();

function watchFileForWindow(win: BrowserWindow, filePath: string): void {
  let perWin = fileWatchers.get(win.id);
  if (!perWin) {
    perWin = new Map();
    fileWatchers.set(win.id, perWin);
  }
  if (perWin.has(filePath)) return;
  try {
    const watcher = watch(filePath, { persistent: false }, (eventType) => {
      const timerKey = `${win.id}:${filePath}`;
      const prev = changeTimers.get(timerKey);
      if (prev) clearTimeout(prev);
      changeTimers.set(
        timerKey,
        setTimeout(async () => {
          changeTimers.delete(timerKey);
          if (win.isDestroyed()) return;
          // Editors that save via rename/replace break the watch handle: re-arm it
          if (eventType === 'rename') {
            perWin?.get(filePath)?.close();
            perWin?.delete(filePath);
          }
          let exists = true;
          try {
            await stat(filePath);
          } catch {
            exists = false;
          }
          if (exists && eventType === 'rename') watchFileForWindow(win, filePath);
          // Only the window that wrote stays quiet; another window showing this file is told
          if (diskStates.isRecentSelfWrite(win.id, filePath)) return;
          win.webContents.send('file:changedOnDisk', { filePath, deleted: !exists });
        }, 350)
      );
    });
    watcher.on('error', () => {
      watcher.close();
      perWin?.delete(filePath);
    });
    perWin.set(filePath, watcher);
  } catch (err) {
    // File missing or not watchable
    logError('watch:file', err);
  }
}

function setWatchedFiles(win: BrowserWindow, paths: string[]): void {
  const wanted = new Set(paths.filter(Boolean));
  const perWin = fileWatchers.get(win.id);
  if (perWin) {
    for (const [p, w] of perWin) {
      if (!wanted.has(p)) {
        w.close();
        perWin.delete(p);
      }
    }
  }
  for (const p of wanted) watchFileForWindow(win, p);
}

// Folder tree: watch the open folder so files created/renamed/deleted outside the app show up
const folderWatchers = new Map<number, { root: string; watcher: FSWatcher; timer?: NodeJS.Timeout }>();

function isRelevantFolderEvent(filename: string | null): boolean {
  if (!filename) return true;
  const parts = filename.split(/[\\/]/);
  if (parts.some((seg) => seg.startsWith('.') || SKIP_DIRS.has(seg))) return false;
  const ext = extname(parts[parts.length - 1]).toLowerCase();
  // No extension is usually a folder; anything else only matters if it is a document
  return ext === '' || MARKDOWN_EXTS.has(ext);
}

function closeFolderWatcher(winId: number): void {
  const entry = folderWatchers.get(winId);
  if (!entry) return;
  if (entry.timer) clearTimeout(entry.timer);
  entry.watcher.close();
  folderWatchers.delete(winId);
}

function setWatchedFolder(win: BrowserWindow, root: string | null): void {
  const existing = folderWatchers.get(win.id);
  if (existing && root && existing.root === root) return;
  closeFolderWatcher(win.id);
  if (!root) return;
  try {
    const entry: { root: string; watcher: FSWatcher; timer?: NodeJS.Timeout } = {
      root,
      watcher: watch(root, { persistent: false, recursive: true }, (_eventType, filename) => {
        if (!isRelevantFolderEvent(filename ? String(filename) : null)) return;
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
          entry.timer = undefined;
          if (!win.isDestroyed()) win.webContents.send('folder:changedOnDisk', { rootPath: root });
        }, 400);
      })
    };
    entry.watcher.on('error', () => closeFolderWatcher(win.id));
    folderWatchers.set(win.id, entry);
  } catch (err) {
    // Folder missing or not watchable: the manual refresh button still works
    logError('watch:folder', err);
  }
}

function disposeWindowWatchers(winId: number): void {
  closeFolderWatcher(winId);
  const perWin = fileWatchers.get(winId);
  if (!perWin) return;
  for (const w of perWin.values()) w.close();
  fileWatchers.delete(winId);
}

// ---------------------------------------------------------------------------
// Unsaved-changes guard on window close / app quit
// ---------------------------------------------------------------------------

const closeAllowed = new Set<number>();
const rendererReady = new Set<number>();
let isQuitting = false;

function installCloseGuard(win: BrowserWindow): void {
  win.on('close', (event) => {
    if (closeAllowed.has(win.id)) return;
    // If the page never finished booting or crashed, never trap the user
    if (!rendererReady.has(win.id) || win.webContents.isCrashed()) return;
    event.preventDefault();
    win.webContents.send('app:queryClose');
  });
  win.webContents.on('render-process-gone', () => rendererReady.delete(win.id));
}

/** Per-window UI state mirrored from the renderer so checkbox/radio menu items stay in sync. */
export interface WindowUiState {
  sourceMode: boolean;
  focusMode: boolean;
  typewriterMode: boolean;
  readOnly: boolean;
  sidebarVisible: boolean;
  statusBar: boolean;
  toolbar: boolean;
  tabBar: boolean;
  /** View → Clean View: all app UI hidden (the window menu bar too). */
  cleanView: boolean;
  lineEnding: LineEnding;
  hasFile: boolean;
}

const DEFAULT_UI_STATE: WindowUiState = {
  sourceMode: false,
  focusMode: false,
  typewriterMode: false,
  readOnly: false,
  sidebarVisible: true,
  statusBar: true,
  toolbar: true,
  tabBar: true,
  cleanView: false,
  lineEnding: 'lf',
  hasFile: false
};

const windowUiStates = new Map<number, WindowUiState>();

function getUiState(win: BrowserWindow | null): WindowUiState {
  return (win && windowUiStates.get(win.id)) || { ...DEFAULT_UI_STATE };
}

/** Sends a generic editor action (handled by the renderer's action dispatcher). */
function sendAction(action: string, arg?: unknown): void {
  getTargetWindow()?.webContents.send('menu:action', action, arg);
}

async function toggleSetting(key: keyof AppSettings, value: unknown): Promise<void> {
  const next = await saveUserSettings({ [key]: value } as Partial<AppSettings>);
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('menu:settingsUpdated', next);
  }
}

/** Encodings offered by "Reopen with Encoding" (labels translated at use time). */
function reopenEncodings(): Array<{ label: string; encoding: string }> {
  return [
    { label: 'UTF-8', encoding: 'utf-8' },
    { label: 'UTF-16 LE', encoding: 'utf-16le' },
    { label: 'UTF-16 BE', encoding: 'utf-16be' },
    { label: t('encoding.euckr'), encoding: 'euc-kr' },
    { label: t('encoding.shiftJis'), encoding: 'shift_jis' },
    { label: t('encoding.gb18030'), encoding: 'gb18030' },
    { label: t('encoding.big5'), encoding: 'big5' },
    { label: t('encoding.windows1252'), encoding: 'windows-1252' }
  ];
}

function buildMenu(): void {
  const win = getTargetWindow();
  const ui = getUiState(win);
  const userThemes = cachedUserThemes;

  // Label = Korean guide title (stable shortcut id); translated by translateMenuLabels.
  const helpGuideItems: Electron.MenuItemConstructorOptions[] = HELP_GUIDE_ORDER.map((id, idx) => ({
    label: helpGuideCommandId(id),
    ...(idx === 0 ? { accelerator: resolveAcc(helpGuideCommandId(id), 'F1') } : {}),
    click: () => openHelpGuideWindow(id)
  }));

  const recentItems: Electron.MenuItemConstructorOptions[] =
    recentFiles.length === 0
      ? [{ label: '(최근 파일 없음)', enabled: false }]
      : recentFiles.map((p) => ({
          label: p.length > 90 ? `…${p.slice(-88)}` : p,
          click: () => void openPathInWindow(getTargetWindow(), p)
        }));

  const builtinThemes: Array<[ThemeId, string]> = Object.entries(THEME_LABELS) as Array<[ThemeId, string]>;

  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: '파일',
      submenu: [
        withAcc('새로 만들기', 'CmdOrCtrl+N', { click: () => createWindow(undefined, { blank: true }) }),
        withAcc('새 탭', 'CmdOrCtrl+T', { click: () => sendMenuAction('menu:newTab') }),
        { type: 'separator' },
        withAcc('열기...', 'CmdOrCtrl+O', {
          click: async () => {
            const target = getTargetWindow();
            try {
              const res = await openMarkdownDialog(target);
              if (res && target) target.webContents.send('menu:opened', res);
            } catch (err) {
              logError('menu:open', err);
              if (target && !target.isDestroyed()) void showOpenError(target, '', err);
            }
          }
        }),
        withAcc('폴더 열기...', 'CmdOrCtrl+Shift+O', {
          click: async () => {
            const target = getTargetWindow();
            const res = await openFolderDialog(target);
            if (res && target) target.webContents.send('menu:folderOpened', res);
          }
        }),
        withAcc('빠른 열기...', 'CmdOrCtrl+P', { click: () => sendMenuAction('menu:quickOpen') }),
        {
          label: '최근 파일 열기',
          submenu: [
            ...recentItems,
            { type: 'separator' },
            {
              label: '목록 지우기',
              enabled: recentFiles.length > 0,
              click: () => void clearRecentFiles()
            }
          ]
        },
        withAcc('닫은 파일 다시 열기', 'CmdOrCtrl+Shift+T', { click: () => sendAction('reopenClosed') }),
        { type: 'separator' },
        withAcc('저장', 'CmdOrCtrl+S', { click: () => sendMenuAction('menu:requestSave', false) }),
        withAcc('다른 이름으로 저장...', 'CmdOrCtrl+Shift+S', {
          click: () => sendMenuAction('menu:requestSave', true)
        }),
        withAcc('모두 저장', undefined, { click: () => sendAction('saveAll') }),
        {
          label: '자동 저장',
          type: 'checkbox',
          checked: cachedSettings.autoSave,
          click: (item) => void toggleSetting('autoSave', item.checked)
        },
        { type: 'separator' },
        withAcc('디스크에서 다시 불러오기', undefined, {
          enabled: ui.hasFile,
          click: () => sendAction('reloadFromDisk')
        }),
        {
          label: '인코딩 지정하여 다시 열기',
          enabled: ui.hasFile,
          submenu: reopenEncodings().map((e) => ({
            label: e.label,
            click: () => sendAction('reloadFromDisk', e.encoding)
          }))
        },
        withAcc('파일 위치 열기', undefined, {
          enabled: ui.hasFile,
          click: () => {
            const target = getTargetWindow();
            const p = target ? windowActivePaths.get(target.id) : null;
            if (p) shell.showItemInFolder(p);
          }
        }),
        { type: 'separator' },
        withAcc('복제', undefined, { click: () => sendAction('duplicate') }),
        withAcc('이름 바꾸기...', undefined, { enabled: ui.hasFile, click: () => sendAction('rename') }),
        withAcc('이동...', undefined, { enabled: ui.hasFile, click: () => sendAction('moveTo') }),
        withAcc('속성', undefined, { click: () => sendAction('properties') }),
        { type: 'separator' },
        {
          label: '가져오기...',
          click: async () => {
            const target = getTargetWindow();
            try {
              const res = await importDocumentWithPandoc(target);
              if (res && target) target.webContents.send('menu:opened', res);
            } catch (err) {
              logError('menu:import', err);
              if (target && !target.isDestroyed()) void showOpenError(target, '', err);
            }
          }
        },
        {
          label: '내보내기',
          submenu: [
            { label: 'HTML로 내보내기...', click: () => sendMenuAction('menu:export', 'html') },
            { label: 'PDF로 내보내기...', click: () => sendMenuAction('menu:export', 'pdf') },
            { type: 'separator' },
            { label: 'Word (.docx)로 내보내기...', click: () => sendMenuAction('menu:export', 'docx') },
            { label: 'EPUB (.epub)로 내보내기...', click: () => sendMenuAction('menu:export', 'epub') },
            { label: 'LaTeX (.tex)로 내보내기...', click: () => sendMenuAction('menu:export', 'latex') },
            { label: 'RTF (.rtf)로 내보내기...', click: () => sendMenuAction('menu:export', 'rtf') },
            { label: 'OpenOffice (.odt)로 내보내기...', click: () => sendMenuAction('menu:export', 'odt') },
            { label: 'MediaWiki로 내보내기...', click: () => sendMenuAction('menu:export', 'mediawiki') },
            { type: 'separator' },
            withAcc('이전 설정으로 내보내기', undefined, { click: () => sendAction('exportPrevious') })
          ]
        },
        withAcc('인쇄...', 'CmdOrCtrl+Shift+P', {
          click: () => getTargetWindow()?.webContents.print()
        }),
        { type: 'separator' },
        withAcc('탭 닫기', 'CmdOrCtrl+W', { click: () => sendMenuAction('menu:closeTab') }),
        withAcc('창 닫기', 'CmdOrCtrl+Shift+W', { click: () => getTargetWindow()?.close() }),
        { type: 'separator' },
        withAcc('환경설정...', 'CmdOrCtrl+,', { click: () => sendMenuAction('menu:openSettings') }),
        { type: 'separator' },
        withAcc('종료', undefined, { click: () => app.quit() })
      ]
    },
    {
      label: '편집',
      submenu: [
        // Routed to the editor's own history (native webContents.undo() bypasses it)
        withAcc('실행 취소', 'CmdOrCtrl+Z', { click: () => sendAction('undo') }),
        withAcc('다시 실행', 'CmdOrCtrl+Y', { click: () => sendAction('redo') }),
        { type: 'separator' },
        { role: 'cut', label: '잘라내기', accelerator: 'CmdOrCtrl+X' },
        { role: 'copy', label: '복사', accelerator: 'CmdOrCtrl+C' },
        { role: 'paste', label: '붙여넣기', accelerator: 'CmdOrCtrl+V' },
        {
          label: '다음으로 복사 / 붙여넣기',
          submenu: [
            withAcc('마크다운으로 복사', 'CmdOrCtrl+Shift+C', { click: () => sendAction('copyAsMarkdown') }),
            withAcc('HTML 코드로 복사', undefined, { click: () => sendAction('copyAsHtml') }),
            withAcc('일반 텍스트로 복사', undefined, { click: () => sendAction('copyAsPlain') }),
            withAcc('MS Word로 복사', undefined, { click: () => sendAction('copyToWord') }),
            withAcc('테마 스타일 없이 복사', undefined, { click: () => sendAction('copyNoTheme') }),
            { type: 'separator' },
            withAcc('일반 텍스트로 붙여넣기', 'CmdOrCtrl+Shift+V', { click: () => sendAction('pastePlain') })
          ]
        },
        { type: 'separator' },
        { role: 'selectAll', label: '전체 선택', accelerator: 'CmdOrCtrl+A' },
        {
          label: '선택',
          submenu: [
            withAcc('스타일 범위 선택', 'CmdOrCtrl+E', { click: () => sendAction('select', 'styled') }),
            withAcc('단어 선택', 'CmdOrCtrl+D', { click: () => sendAction('select', 'word') }),
            withAcc('줄 / 문장 선택', 'CmdOrCtrl+L', { click: () => sendAction('select', 'sentence') }),
            withAcc('문단 / 블록 선택', undefined, { click: () => sendAction('select', 'block') })
          ]
        },
        {
          label: '삭제',
          submenu: [
            withAcc('단어 삭제', 'CmdOrCtrl+Shift+D', { click: () => sendAction('delete', 'word') }),
            withAcc('스타일 범위 삭제', undefined, { click: () => sendAction('delete', 'styled') }),
            withAcc('줄 / 문장 삭제', undefined, { click: () => sendAction('delete', 'sentence') }),
            withAcc('문단 / 블록 삭제', undefined, { click: () => sendAction('delete', 'block') })
          ]
        },
        {
          label: '이동',
          submenu: [
            withAcc('맨 위로', undefined, { click: () => sendAction('jump', 'top') }),
            withAcc('선택 영역으로', 'CmdOrCtrl+J', { click: () => sendAction('jump', 'selection') }),
            withAcc('맨 아래로', undefined, { click: () => sendAction('jump', 'bottom') })
          ]
        },
        { type: 'separator' },
        withAcc('블록 원문 편집', 'CmdOrCtrl+Alt+E', { click: () => sendAction('editBlockSource') }),
        withAcc('서식 원문 편집', 'CmdOrCtrl+Alt+M', { click: () => sendAction('editMarkSource') }),
        { type: 'separator' },
        {
          label: '수식 도구',
          submenu: [
            { label: '모든 수식 새로고침', click: () => sendMenuAction('menu:format', 'refreshMath') },
            { type: 'separator' },
            withAcc('MathML로 복사', undefined, { click: () => sendAction('copyMathML') }),
            withAcc('TeX로 복사', undefined, { click: () => sendAction('copyTeX') }),
            { type: 'separator' },
            {
              label: '수식 자동 번호',
              type: 'checkbox',
              checked: cachedSettings.autoNumberMath,
              click: (item) => void toggleSetting('autoNumberMath', item.checked)
            }
          ]
        },
        {
          label: '이미지 도구',
          submenu: [
            withAcc('로컬 이미지 삽입...', 'CmdOrCtrl+Shift+I', { click: () => sendMenuAction('menu:insertImage') }),
            {
              label: '로컬 이미지 삽입 시',
              submenu: (
                [
                  ['none', '아무것도 하지 않음 (경로 그대로)'],
                  ['copy', '지정 폴더로 이미지 복사'],
                  ['upload', '이미지 업로더로 업로드']
                ] as Array<[AppSettings['imageInsertAction'], string]>
              ).map(([value, label]) => ({
                label,
                type: 'radio' as const,
                checked: cachedSettings.imageInsertAction === value,
                click: () => void toggleSetting('imageInsertAction', value)
              }))
            },
            {
              label: '가능하면 상대 경로 사용',
              type: 'checkbox',
              checked: cachedSettings.imageUseRelativePath,
              click: (item) => void toggleSetting('imageUseRelativePath', item.checked)
            },
            { type: 'separator' },
            { label: '이미지 전체 설정...', click: () => sendAction('openSettingsPane', 'image') }
          ]
        },
        {
          label: '코드 도구',
          submenu: [
            withAcc('코드 내용 복사', undefined, { click: () => sendAction('copyCodeContent') }),
            { type: 'separator' },
            withAcc('선택 영역 자동 들여쓰기', undefined, { click: () => sendAction('codeIndent', 'selection') }),
            withAcc('전체 코드 자동 들여쓰기', undefined, { click: () => sendAction('codeIndent', 'all') })
          ]
        },
        {
          label: '공백 및 줄바꿈',
          submenu: [
            {
              label: 'Windows 줄 끝 (CRLF)',
              type: 'radio',
              checked: ui.lineEnding === 'crlf',
              click: () => sendAction('lineEnding', 'crlf')
            },
            {
              label: 'Unix 줄 끝 (LF)',
              type: 'radio',
              checked: ui.lineEnding === 'lf',
              click: () => sendAction('lineEnding', 'lf')
            },
            { type: 'separator' },
            {
              label: '저장 시 마지막 줄바꿈 추가',
              type: 'checkbox',
              checked: cachedSettings.insertFinalNewline,
              click: (item) => void toggleSetting('insertFinalNewline', item.checked)
            },
            { type: 'separator' },
            {
              label: '문단 첫 줄 들여쓰기',
              type: 'checkbox',
              checked: cachedSettings.indentFirstLine,
              click: (item) => void toggleSetting('indentFirstLine', item.checked)
            },
            {
              label: '단일 줄바꿈 유지',
              type: 'checkbox',
              checked: cachedSettings.preserveSingleLineBreak,
              click: (item) => void toggleSetting('preserveSingleLineBreak', item.checked)
            },
            {
              label: '<br/> 표시',
              type: 'checkbox',
              checked: cachedSettings.visibleBr,
              click: (item) => void toggleSetting('visibleBr', item.checked)
            }
          ]
        },
        {
          label: '스마트 문장 부호',
          submenu: [
            {
              label: '스마트 인용 (“...” / ‘...’)',
              type: 'checkbox',
              checked: cachedSettings.smartQuotes,
              click: (item) => void toggleSetting('smartQuotes', item.checked)
            },
            {
              label: '스마트 대시 (– / — / …)',
              type: 'checkbox',
              checked: cachedSettings.smartDashes,
              click: (item) => void toggleSetting('smartDashes', item.checked)
            },
            { label: '텍스트 대치 규칙 편집...', click: () => sendAction('openSettingsPane', 'editor') }
          ]
        },
        { type: 'separator' },
        {
          label: '찾기 및 바꾸기',
          submenu: [
            withAcc('찾기...', 'CmdOrCtrl+F', { click: () => sendMenuAction('menu:find', false) }),
            withAcc('다음 찾기', 'F3', { click: () => sendAction('findStep', 1) }),
            withAcc('이전 찾기', 'Shift+F3', { click: () => sendAction('findStep', -1) }),
            withAcc('바꾸기...', 'CmdOrCtrl+H', { click: () => sendMenuAction('menu:find', true) })
          ]
        },
        {
          label: '맞춤법 검사 (입력 중)',
          type: 'checkbox',
          checked: cachedSettings.spellcheckEnabled,
          click: (item) => void toggleSetting('spellcheckEnabled', item.checked)
        },
        { type: 'separator' },
        withAcc('이모지 및 기호', 'Super+.', {
          registerAccelerator: false,
          click: () => {
            try {
              app.showEmojiPanel();
            } catch {
              // Not supported on this platform
            }
          }
        })
      ]
    },
    {
      label: '문단',
      submenu: [
        withAcc('제목 1', 'CmdOrCtrl+1', { click: () => sendMenuAction('menu:format', 'heading:1') }),
        withAcc('제목 2', 'CmdOrCtrl+2', { click: () => sendMenuAction('menu:format', 'heading:2') }),
        withAcc('제목 3', 'CmdOrCtrl+3', { click: () => sendMenuAction('menu:format', 'heading:3') }),
        withAcc('제목 4', 'CmdOrCtrl+4', { click: () => sendMenuAction('menu:format', 'heading:4') }),
        withAcc('제목 5', 'CmdOrCtrl+5', { click: () => sendMenuAction('menu:format', 'heading:5') }),
        withAcc('제목 6', 'CmdOrCtrl+6', { click: () => sendMenuAction('menu:format', 'heading:6') }),
        { type: 'separator' },
        withAcc('본문', 'CmdOrCtrl+0', { click: () => sendMenuAction('menu:format', 'paragraph') }),
        { type: 'separator' },
        withAcc('제목 수준 올리기', 'CmdOrCtrl+=', { click: () => sendMenuAction('menu:format', 'heading:increase') }),
        withAcc('제목 수준 낮추기', 'CmdOrCtrl+-', { click: () => sendMenuAction('menu:format', 'heading:decrease') }),
        { type: 'separator' },
        {
          label: '표',
          submenu: [
            withAcc('표 삽입', 'CmdOrCtrl+Alt+T', { click: () => sendMenuAction('menu:format', 'table') }),
            { type: 'separator' },
            { label: '위에 행 추가', click: () => sendMenuAction('menu:format', 'table:addRowBefore') },
            withAcc('아래에 행 추가', 'CmdOrCtrl+Enter', {
              registerAccelerator: false,
              click: () => sendMenuAction('menu:format', 'table:addRowAfter')
            }),
            { label: '앞에 열 추가', click: () => sendMenuAction('menu:format', 'table:addColBefore') },
            { label: '뒤에 열 추가', click: () => sendMenuAction('menu:format', 'table:addColAfter') },
            { type: 'separator' },
            { label: '행 위로 이동', click: () => sendMenuAction('menu:format', 'table:moveRowUp') },
            { label: '행 아래로 이동', click: () => sendMenuAction('menu:format', 'table:moveRowDown') },
            { label: '열 왼쪽으로 이동', click: () => sendMenuAction('menu:format', 'table:moveColLeft') },
            { label: '열 오른쪽으로 이동', click: () => sendMenuAction('menu:format', 'table:moveColRight') },
            { type: 'separator' },
            withAcc('행 삭제', 'CmdOrCtrl+Shift+Backspace', {
              registerAccelerator: false,
              click: () => sendMenuAction('menu:format', 'table:deleteRow')
            }),
            { label: '열 삭제', click: () => sendMenuAction('menu:format', 'table:deleteCol') },
            { type: 'separator' },
            { label: '표 소스 정렬', click: () => sendMenuAction('menu:format', 'table:togglePretty') },
            { label: '표 복사 (마크다운)', click: () => sendAction('copyTable') },
            { label: '표 삭제', click: () => sendMenuAction('menu:format', 'table:deleteTable') }
          ]
        },
        withAcc('코드 펜스', 'CmdOrCtrl+Shift+K', { click: () => sendMenuAction('menu:format', 'code_block') }),
        withAcc('수식 블록', 'CmdOrCtrl+Shift+M', { click: () => sendMenuAction('menu:format', 'math_block') }),
        { label: 'HTML 블록', click: () => sendMenuAction('menu:format', 'html_block') },
        {
          label: '다이어그램',
          submenu: [
            { label: 'Mermaid 다이어그램', click: () => sendMenuAction('menu:format', 'diagram:mermaid') },
            { label: '시퀀스 다이어그램 (Sequence)', click: () => sendMenuAction('menu:format', 'diagram:sequence') },
            { label: '플로우차트 (Flowchart)', click: () => sendMenuAction('menu:format', 'diagram:flow') }
          ]
        },
        { type: 'separator' },
        withAcc('인용', 'CmdOrCtrl+Shift+Q', { click: () => sendMenuAction('menu:format', 'blockquote') }),
        {
          label: '알림 (Alert)',
          submenu: [
            { label: '노트 (NOTE)', click: () => sendMenuAction('menu:format', 'callout:NOTE') },
            { label: '팁 (TIP)', click: () => sendMenuAction('menu:format', 'callout:TIP') },
            { label: '중요 (IMPORTANT)', click: () => sendMenuAction('menu:format', 'callout:IMPORTANT') },
            { label: '경고 (WARNING)', click: () => sendMenuAction('menu:format', 'callout:WARNING') },
            { label: '주의 (CAUTION)', click: () => sendMenuAction('menu:format', 'callout:CAUTION') }
          ]
        },
        { type: 'separator' },
        withAcc('순서 있는 목록', 'CmdOrCtrl+Shift+[', { click: () => sendMenuAction('menu:format', 'ordered_list') }),
        withAcc('순서 없는 목록', 'CmdOrCtrl+Shift+]', { click: () => sendMenuAction('menu:format', 'bullet_list') }),
        withAcc('작업 목록', 'CmdOrCtrl+Shift+X', { click: () => sendMenuAction('menu:format', 'task_list') }),
        {
          label: '작업 상태',
          submenu: [
            { label: '작업 상태 전환', click: () => sendAction('task', 'toggle') },
            { label: '완료로 표시', click: () => sendAction('task', 'complete') },
            { label: '미완료로 표시', click: () => sendAction('task', 'incomplete') }
          ]
        },
        {
          label: '목록 들여쓰기',
          submenu: [
            withAcc('들여쓰기', 'CmdOrCtrl+]', { click: () => sendAction('listIndent', 1) }),
            withAcc('내어쓰기', 'CmdOrCtrl+[', { click: () => sendAction('listIndent', -1) })
          ]
        },
        { type: 'separator' },
        { label: '위에 문단 삽입', click: () => sendAction('insertParagraph', 'before') },
        { label: '아래에 문단 삽입', click: () => sendAction('insertParagraph', 'after') },
        { type: 'separator' },
        {
          label: '링크 참조',
          submenu: [
            withAcc('링크 삽입 (URL)...', 'CmdOrCtrl+Alt+K', { click: () => sendAction('insertLinkByUrl') }),
            withAcc('웹 이미지 삽입 (URL)...', 'CmdOrCtrl+Alt+I', { click: () => sendAction('insertImageByUrl') })
          ]
        },
        { label: '각주', click: () => sendAction('insertFootnote') },
        { label: '수평선', click: () => sendMenuAction('menu:format', 'horizontal_rule') },
        { label: '목차 ([toc])', click: () => sendMenuAction('menu:format', 'toc') },
        { label: 'YAML 머리말', click: () => sendMenuAction('menu:format', 'front_matter') }
      ]
    },
    {
      label: '서식',
      submenu: [
        withAcc('굵게', 'CmdOrCtrl+B', { click: () => sendMenuAction('menu:format', 'strong') }),
        withAcc('기울임', 'CmdOrCtrl+I', { click: () => sendMenuAction('menu:format', 'em') }),
        withAcc('밑줄', 'CmdOrCtrl+U', { click: () => sendMenuAction('menu:format', 'underline') }),
        withAcc('코드', 'CmdOrCtrl+Shift+`', { click: () => sendMenuAction('menu:format', 'code') }),
        { type: 'separator' },
        withAcc('인라인 수식', 'CmdOrCtrl+Shift+E', { click: () => sendMenuAction('menu:format', 'inline_math') }),
        withAcc('취소선', 'Alt+Shift+5', { click: () => sendMenuAction('menu:format', 'strike') }),
        withAcc('강조 (형광펜)', 'CmdOrCtrl+Shift+H', { click: () => sendMenuAction('menu:format', 'highlight') }),
        { label: '위 첨자', click: () => sendMenuAction('menu:format', 'sup') },
        { label: '아래 첨자', click: () => sendMenuAction('menu:format', 'sub') },
        withAcc('주석', undefined, { click: () => sendAction('insertComment') }),
        { type: 'separator' },
        withAcc('하이퍼링크', 'CmdOrCtrl+K', { click: () => sendMenuAction('menu:format', 'link') }),
        { label: '이미지 삽입...', click: () => sendMenuAction('menu:insertImage') },
        { type: 'separator' },
        withAcc('서식 지우기', 'CmdOrCtrl+\\', { click: () => sendMenuAction('menu:format', 'clearFormat') })
      ]
    },
    {
      label: '보기',
      submenu: [
        {
          label: '소스 코드 모드',
          type: 'checkbox',
          checked: ui.sourceMode,
          accelerator: resolveAcc('소스 코드 모드', 'CmdOrCtrl+/'),
          click: () => sendMenuAction('menu:toggleSource')
        },
        { type: 'separator' },
        {
          label: '사이드바',
          type: 'checkbox',
          checked: ui.sidebarVisible,
          accelerator: resolveAcc('사이드바', 'CmdOrCtrl+Shift+L'),
          click: () => sendMenuAction('menu:viewAction', 'toggleSidebar')
        },
        withAcc('개요', 'CmdOrCtrl+Shift+1', { click: () => sendMenuAction('menu:viewAction', 'sidebar:outline') }),
        withAcc('문서 목록', 'CmdOrCtrl+Shift+2', {
          click: () => sendMenuAction('menu:viewAction', 'sidebar:files:list')
        }),
        withAcc('파일 트리', 'CmdOrCtrl+Shift+3', {
          click: () => sendMenuAction('menu:viewAction', 'sidebar:files:tree')
        }),
        withAcc('검색', 'CmdOrCtrl+Shift+F', { click: () => sendMenuAction('menu:viewAction', 'sidebar:search') }),
        { type: 'separator' },
        {
          label: '포커스 모드',
          type: 'checkbox',
          checked: ui.focusMode,
          accelerator: resolveAcc('포커스 모드', 'F8'),
          click: () => sendMenuAction('menu:viewAction', 'toggleFocus')
        },
        {
          label: '타자기 모드',
          type: 'checkbox',
          checked: ui.typewriterMode,
          accelerator: resolveAcc('타자기 모드', 'F9'),
          click: () => sendMenuAction('menu:viewAction', 'toggleTypewriter')
        },
        {
          label: '읽기 전용 모드',
          type: 'checkbox',
          checked: ui.readOnly,
          ...(resolveAcc('읽기 전용 모드') ? { accelerator: resolveAcc('읽기 전용 모드') } : {}),
          click: () => sendMenuAction('menu:viewAction', 'toggleReadOnly')
        },
        { type: 'separator' },
        {
          label: '상태 표시줄',
          type: 'checkbox',
          checked: ui.statusBar,
          click: (item) => void toggleSetting('showStatusBar', item.checked)
        },
        {
          label: '도구 모음',
          type: 'checkbox',
          checked: ui.toolbar,
          click: (item) => void toggleSetting('showToolbar', item.checked)
        },
        {
          label: '탭 막대',
          type: 'checkbox',
          checked: ui.tabBar,
          click: (item) => void toggleSetting('showTabBar', item.checked)
        },
        {
          label: '깔끔하게 보기',
          type: 'checkbox',
          checked: ui.cleanView,
          accelerator: resolveAcc('깔끔하게 보기', 'CmdOrCtrl+Alt+H'),
          click: () => sendMenuAction('menu:viewAction', 'toggleCleanView')
        },
        withAcc('단어 수 팝오버 토글', undefined, { click: () => sendAction('toggleWordCount') }),
        withAcc('개요 팝오버 토글', 'CmdOrCtrl+Alt+O', { click: () => sendAction('toggleOutlinePopover') }),
        { type: 'separator' },
        withAcc('열린 문서 간 전환', 'CmdOrCtrl+Tab', { click: () => sendAction('switchTab', 1) }),
        withAcc('이전 문서로 전환', 'CmdOrCtrl+Shift+Tab', { click: () => sendAction('switchTab', -1) }),
        { type: 'separator' },
        { role: 'togglefullscreen', label: '전체 화면', accelerator: resolveAcc('전체 화면', 'F11') },
        {
          label: '항상 위에',
          type: 'checkbox',
          checked: Boolean(win?.isAlwaysOnTop()),
          ...(resolveAcc('항상 위에') ? { accelerator: resolveAcc('항상 위에') } : {}),
          click: (menuItem) => getTargetWindow()?.setAlwaysOnTop(menuItem.checked)
        },
        { type: 'separator' },
        { role: 'resetZoom', label: '실제 크기', accelerator: 'CmdOrCtrl+Shift+0' },
        { role: 'zoomIn', label: '확대', accelerator: 'CmdOrCtrl+Shift+=' },
        { role: 'zoomOut', label: '축소', accelerator: 'CmdOrCtrl+Shift+-' },
        { type: 'separator' },
        { role: 'toggleDevTools', label: '개발자 도구 토글', accelerator: 'Shift+F12' }
      ]
    },
    {
      label: '테마',
      submenu: [
        // Label = Korean THEME_LABELS entry (stable shortcut id); shown as themeLabel(id)
        ...builtinThemes.map(([id, label]) =>
          withDisplay(
            {
              label,
              type: 'radio' as const,
              checked: !cachedSettings.customTheme && cachedSettings.theme === id,
              click: () => sendMenuAction('menu:setTheme', id)
            },
            themeLabel(id)
          )
        ),
        ...(userThemes.length > 0 ? [{ type: 'separator' as const }] : []),
        // Label keeps the Korean "(사용자 테마)" form as the shortcut id; shown translated
        ...userThemes.map((name) =>
          withDisplay(
            {
              label: `${name} (사용자 테마)`,
              type: 'radio' as const,
              checked: cachedSettings.customTheme === name,
              click: () => sendAction('setCustomTheme', name)
            },
            t('theme.userTheme', { name })
          )
        ),
        { type: 'separator' },
        {
          label: '테마 폴더 열기',
          click: async () => {
            const dir = await ensureThemesDir();
            void shell.openPath(dir);
          }
        },
        {
          label: '테마 목록 새로고침',
          click: async () => {
            await refreshUserThemes();
            buildMenu();
          }
        }
      ]
    },
    {
      label: '도움말',
      submenu: [
        ...helpGuideItems,
        { type: 'separator' },
        { label: '변경 내역 (Change Log)', click: () => void openBundledDoc('CHANGELOG.md', t('help.changelogTitle')) },
        { label: 'exe 빌드 안내', click: () => void openBundledDoc('docs/BUILD.md', t('help.buildTitle')) },
        { type: 'separator' },
        withAcc('단축키 설정...', undefined, { click: () => sendAction('openSettingsPane', 'shortcuts') }),
        withAcc('환경설정 열기...', undefined, { click: () => sendMenuAction('menu:openSettings') }),
        {
          label: '설정 파일 위치 열기 (conf.user.json)',
          click: () => shell.showItemInFolder(getSettingsPath())
        },
        { type: 'separator' },
        { label: '정보', click: () => showAboutDialog() }
      ]
    }
  ];

  shortcutCatalog = [];
  applyCustomAccelerators(template, []);
  translateMenuLabels(template);
  try {
    // macOS takes the first menu as the app menu (named after the app); without this item
    // the "파일" menu would turn into it.
    const finalTemplate: Electron.MenuItemConstructorOptions[] =
      process.platform === 'darwin' ? [{ role: 'appMenu' }, ...template] : template;
    Menu.setApplicationMenu(Menu.buildFromTemplate(finalTemplate));
  } catch (err) {
    // A malformed accelerator in conf.user.json must never leave the app without a menu
    console.error('[menu] invalid custom shortcut, falling back to defaults:', err);
    const saved = cachedSettings.keyBinding;
    cachedSettings = { ...cachedSettings, keyBinding: {} };
    try {
      buildMenu();
    } finally {
      cachedSettings = { ...cachedSettings, keyBinding: saved };
    }
  }
}

handleIpc('shortcuts:list', async () => shortcutCatalog);

async function openMarkdownDialog(
  targetWin: BrowserWindow | null
): Promise<{ filePath: string; content: string; encoding: string } | null> {
  if (!targetWin) return null;
  const activePath = windowActivePaths.get(targetWin.id);
  const result = await dialog.showOpenDialog(targetWin, {
    properties: ['openFile'],
    ...(activePath ? { defaultPath: dirname(activePath) } : {}),
    filters: [
      { name: t('filter.markdown'), extensions: [...DOCUMENT_EXTS].map((ext) => ext.slice(1)) },
      { name: t('filter.allFiles'), extensions: ['*'] }
    ]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const filePath = result.filePaths[0];
  let text: string;
  let encoding: string;
  try {
    ({ text, encoding } = await readDocument(targetWin.id, filePath));
  } catch (err) {
    logError('file:open', err);
    await showOpenError(targetWin, filePath, err);
    return null;
  }
  windowActivePaths.set(targetWin.id, filePath);
  grantWritePath(targetWin, filePath);
  targetWin.setTitle(windowTitle(basename(filePath)));
  noteRecentFile(filePath);
  return { filePath, content: text, encoding };
}

async function openFolderDialog(targetWin: BrowserWindow | null): Promise<{ rootPath: string; tree: FileTreeNode[] } | null> {
  if (!targetWin) return null;
  const result = await dialog.showOpenDialog(targetWin, {
    properties: ['openDirectory']
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const rootPath = result.filePaths[0];
  const tree = await scanDirectoryTree(rootPath);
  grantFolder(targetWin, rootPath);
  noteRecentFolder(rootPath);
  return { rootPath, tree };
}

// ---------------------------------------------------------------------------
// Recent folders 
// ---------------------------------------------------------------------------

let recentFolders: string[] = [];

function getRecentFoldersPath(): string {
  return join(app.getPath('userData'), 'recent-folders.json');
}

async function loadRecentFolders(): Promise<void> {
  try {
    const raw = JSON.parse(await readFile(getRecentFoldersPath(), 'utf8')) as unknown;
    recentFolders = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string').slice(0, 12) : [];
  } catch {
    recentFolders = [];
  }
}

function noteRecentFolder(dirPath: string): void {
  recentFolders = pushRecentPath(recentFolders, dirPath, 12);
  void (async () => {
    try {
      await mkdir(dirname(getRecentFoldersPath()), { recursive: true });
      await writeFileAtomic(getRecentFoldersPath(), JSON.stringify(recentFolders, null, 2));
    } catch (err) {
      logError('recentFolders:save', err);
    }
  })();
}

handleIpc('folders:recent', async () => {
  const alive: string[] = [];
  for (const p of recentFolders) {
    if (existsSync(p)) alive.push(p);
  }
  return alive;
});

handleIpc('folders:openPath', async (evt, dirPath: string) => {
  if (typeof dirPath !== 'string' || !existsSync(dirPath)) return null;
  const win = BrowserWindow.fromWebContents(evt.sender);
  const tree = await scanDirectoryTree(dirPath);
  // The path comes from the page. Only a folder the user already chose (a recent folder, or
  // the folder of a file this window may write) becomes a recent, write-trusted folder.
  const known =
    !!win &&
    (isKnownFolder(win, dirPath) ||
      pathGrants.fileGrants(win.id).some((p) => dirname(p) === normalizeFsPath(dirPath)));
  if (known) {
    grantFolder(win, dirPath);
    noteRecentFolder(dirPath);
  }
  return { rootPath: dirPath, tree };
});

function getPandocCommand(): string {
  return cachedSettings.pandocPath || 'pandoc';
}

function fallbackHtmlToMarkdown(html: string): string {
  const out = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, lvl, text) => `\n${'#'.repeat(Number(lvl))} ${text.replace(/<[^>]+>/g, '').trim()}\n\n`)
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
    .replace(/<img[^>]+src=["']([^"']+)["'][^>]*alt=["']([^"']*)["'][^>]*\/?>/gi, '![$2]($1)')
    .replace(/<br\s*\/?>/gi, '  \n')
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
  return out.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/**
 * Suggested document path for an imported file: next to the source, under a name that is not
 * taken. An existing `.md` is never handed out, or the first save would silently replace it.
 */
function freeMarkdownPathFor(sourcePath: string): string {
  const stem = sourcePath.replace(/\.[^.\\/]+$/, '');
  let candidate = `${stem}.md`;
  for (let i = 2; existsSync(candidate) && i < 1000; i++) candidate = `${stem}-${i}.md`;
  return candidate;
}

async function importDocumentWithPandoc(
  targetWin: BrowserWindow | null
): Promise<{ filePath: string; content: string } | null> {
  if (!targetWin) return null;
  const result = await dialog.showOpenDialog(targetWin, {
    properties: ['openFile'],
    filters: [
      {
        name: t('filter.importable'),
        extensions: ['docx', 'epub', 'html', 'htm', 'tex', 'latex', 'rtf', 'odt', 'rst', 'org', 'wiki']
      },
      { name: t('filter.allFiles'), extensions: ['*'] }
    ]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const filePath = result.filePaths[0];
  const ext = extname(filePath).toLowerCase();

  try {
    const { stdout } = await execFileAsync(
      getPandocCommand(),
      [filePath, '-t', 'gfm', '--wrap=none', '-o', '-'],
      { maxBuffer: 20 * 1024 * 1024 }
    );
    return { filePath: freeMarkdownPathFor(filePath), content: stdout };
  } catch (err) {
    if (ext === '.html' || ext === '.htm') {
      try {
        const rawHtml = await readFile(filePath, 'utf8');
        return { filePath: freeMarkdownPathFor(filePath), content: fallbackHtmlToMarkdown(rawHtml) };
      } catch (readErr) {
        logError('import:read', readErr);
        await showOpenError(targetWin, filePath, readErr);
        return null;
      }
    }
    const msg = err instanceof Error ? err.message : String(err);
    await dialog.showMessageBox(targetWin, {
      type: 'warning',
      title: t('pandoc.requiredTitle'),
      message: t('pandoc.importRequired', { ext }),
      detail: t('pandoc.installHint', { error: msg }),
      buttons: [t('dialog.ok')]
    });
    return null;
  }
}

handleIpc('file:open', async (evt) => {
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  return openMarkdownDialog(win);
});

handleIpc(
  'file:save',
  async (
    evt,
    payload: { content: string; filePath?: string | null; saveAs?: boolean; background?: boolean }
  ) => {
    const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
    if (!win) return null;
    // Autosave passes `background`: it never opens a dialog, it just skips this round
    const interactive = !payload.background;
    let targetPath = payload.saveAs ? null : (payload.filePath ?? null);
    let pickedInDialog = false;
    if (targetPath && !mayWriteWithoutAsking(win, targetPath)) {
      if (!interactive || !(await confirmUnknownWrite(win, targetPath))) return null;
    }
    if (!targetPath) {
      if (!interactive) return null;
      const result = await dialog.showSaveDialog(win, {
        defaultPath: payload.filePath ?? `${t('file.untitled')}.md`,
        filters: [{ name: t('filter.markdown'), extensions: ['md', 'markdown'] }]
      });
      if (result.canceled || !result.filePath) return null;
      targetPath = result.filePath;
      pickedInDialog = true;
    }

    // The save dialog already asked about replacing a file; otherwise make sure nobody else
    // (another program, or another window of this app) changed the document since this
    // window last read or wrote it.
    let known = pickedInDialog ? undefined : diskStates.get(win.id, targetPath);
    let conflict = false;
    if (known) {
      conflict = await changedOnDiskSince(targetPath, known);
    } else if (!pickedInDialog) {
      // This window never read the file it is about to replace (a restored draft, for
      // example). Take the encoding from what is on disk, and ask like for any other change.
      const onDisk = await readDiskState(targetPath);
      if (onDisk) {
        known = onDisk;
        conflict = true;
      }
    }
    if (conflict) {
      if (!interactive) return null;
      const res = await dialog.showMessageBox(win, {
        type: 'warning',
        title: t('file.conflictTitle'),
        message: t('file.conflict', { name: basename(targetPath) }),
        detail: t('file.conflictDetail'),
        buttons: [t('file.conflictOverwrite'), t('dialog.cancel')],
        defaultId: 1,
        cancelId: 1,
        noLink: true
      });
      if (res.response !== 0) return null;
    }

    let outContent = payload.content;
    if (cachedSettings.insertFinalNewline && !outContent.endsWith('\n')) {
      outContent += outContent.includes('\r\n') ? '\r\n' : '\n';
    }

    // A document keeps the encoding (and byte-order mark) it was opened with. Text that the
    // encoding cannot represent is saved as UTF-8 instead, and the page is told so.
    const wantedEncoding = known?.encoding ?? 'utf-8';
    let usedEncoding = wantedEncoding;
    let bom = known?.bom ?? false;
    let bytes = encodeText(outContent, wantedEncoding, bom);
    if (!bytes) {
      usedEncoding = 'utf-8';
      bom = false;
      bytes = new TextEncoder().encode(outContent);
    }

    diskStates.markSelfWrite(win.id, targetPath);
    try {
      await writeFileAtomic(targetPath, bytes);
    } catch (err) {
      logError('file:save', err);
      if (interactive) {
        await dialog.showMessageBox(win, {
          type: 'error',
          title: t('file.saveFailedTitle'),
          message: t('file.saveFailed', { path: targetPath }),
          detail: err instanceof Error ? err.message : String(err),
          buttons: [t('dialog.ok')]
        });
      }
      return null;
    }
    diskStates.markSelfWrite(win.id, targetPath);
    try {
      const st = await stat(targetPath);
      diskStates.set(win.id, targetPath, {
        mtimeMs: st.mtimeMs,
        size: st.size,
        hash: hashBytes(bytes),
        encoding: usedEncoding,
        bom
      });
    } catch (err) {
      logError('file:save:stat', err);
    }
    grantWritePath(win, targetPath);
    windowActivePaths.set(win.id, targetPath);
    win.setTitle(windowTitle(basename(targetPath)));
    noteRecentFile(targetPath);
    return { filePath: targetPath, encoding: usedEncoding, encodingFallback: usedEncoding !== wantedEncoding };
  }
);

handleIpc('file:setWindowContext', async (evt, payload: { title: string; filePath: string | null }) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (!win) return;
  const prev = windowActivePaths.get(win.id) ?? null;
  windowActivePaths.set(win.id, payload.filePath);
  win.setTitle(windowTitle(payload.title));
  // The path comes from the page: it joins the recent files (which may be saved without
  // asking) only when this window may already write it, so the call cannot widen that set.
  if (payload.filePath && payload.filePath !== prev && mayWriteWithoutAsking(win, payload.filePath)) {
    noteRecentFile(payload.filePath);
  }
});

handleIpc('file:pickImage', async (evt) => {
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  if (!win) return null;
  const result = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: t('filter.images'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

/** What a refused image source resolves to: an `mdlocal` URL without a path, which never loads. */
const BLOCKED_IMAGE_SRC = 'mdlocal://blocked';

handleIpc(
  'file:resolveImageSrc',
  async (evt, rawSrc: string, rootUrl?: string | null, baseFilePath?: string | null) => {
    if (!rawSrc) return '';
    const cleaned = rawSrc.trim().replace(/^<|>$/g, '');
    if (/^(https?:|data:|blob:|mdlocal:)/i.test(cleaned)) return cleaned;

    const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
    const filePath = baseFilePath ?? (win ? (windowActivePaths.get(win.id) ?? null) : null);
    let absPath: string;
    if (/^file:/i.test(cleaned)) {
      try {
        absPath = decodeURIComponent(new URL(cleaned).pathname.replace(/^\/([a-zA-Z]:)/, '$1'));
      } catch {
        absPath = cleaned.replace(/^file:\/\/\/?/i, '');
      }
    } else {
      const baseDir = filePath ? dirname(filePath) : process.cwd();

      let decoded = cleaned;
      try {
        decoded = decodeURIComponent(cleaned);
      } catch {
        // Keep raw if not valid URI component
      }

      if (rootUrl && decoded.startsWith('/')) {
        const cleanRoot = rootUrl.replace(/^file:\/\/\/?/i, '');
        absPath = resolve(cleanRoot, decoded.replace(/^\/+/, ''));
      } else {
        absPath = isAbsolute(decoded) ? decoded : resolve(baseDir, decoded);
      }
    }

    // An image on another machine (also through `typora-root-url`) would make Windows log in
    // to it as soon as the document is shown
    if (!isNetworkPathAllowed(absPath, filePath)) return BLOCKED_IMAGE_SRC;
    return `mdlocal://local?path=${encodeURIComponent(absPath)}`;
  }
);

handleIpc(
  'image:copyToFolder',
  async (
    evt,
    payload: { src?: string; dataUrl?: string; fileName?: string; targetFolder?: string }
  ) => {
    const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
    const activeFile = win ? (windowActivePaths.get(win.id) ?? null) : null;
    const baseDir = activeFile ? dirname(activeFile) : app.getPath('pictures');
    // `targetFolder` and `fileName` come from the page (front matter, alt text): the folder is
    // followed only inside the document's folder or the opened folder, the name is made plain
    const destDir = resolveImageCopyDir({
      requested: typeof payload.targetFolder === 'string' ? payload.targetFolder : null,
      configured: cachedSettings.imageCopyFolder,
      baseDir,
      folderRoots: win ? pathGrants.folderGrants(win.id) : []
    });
    await mkdir(destDir, { recursive: true });

    let rawName = plainImageFileName(
      String(payload.fileName || (payload.src ? basename(payload.src) : '')),
      `image-${Date.now()}.png`
    );
    if (!extname(rawName)) rawName += '.png';
    // Data decoded from the page is only ever stored under an image extension
    if (payload.dataUrl && !LOCAL_IMAGE_MIME[extname(rawName).toLowerCase()]) rawName += '.png';
    const ext = extname(rawName);
    const stem = basename(rawName, ext);
    let destPath = join(destDir, rawName);
    try {
      await stat(destPath);
      destPath = join(destDir, `${stem}-${Date.now()}${ext}`);
    } catch {
      // Destination does not exist yet
    }

    if (payload.dataUrl) {
      const m = /^data:image\/[a-zA-Z0-9+.-]+;base64,(.+)$/.exec(payload.dataUrl);
      if (!m) return null;
      await writeFile(destPath, Buffer.from(m[1], 'base64'));
    } else if (payload.src) {
      if (/^https?:/i.test(payload.src)) return { src: payload.src, absPath: payload.src };
      const sourcePath = isAbsolute(payload.src) ? payload.src : resolve(baseDir, payload.src);
      if (resolve(sourcePath) !== resolve(destPath)) {
        await copyFile(sourcePath, destPath);
      }
    } else {
      return null;
    }

    const rel = activeFile && cachedSettings.imageUseRelativePath
      ? relative(baseDir, destPath).replace(/\\/g, '/')
      : destPath;
    return { src: rel, absPath: destPath };
  }
);

handleIpc(
  'image:upload',
  async (evt, payload: { src?: string; dataUrl?: string; fileName?: string }) => {
    const cmdTemplate = cachedSettings.imageUploadCommand.trim();
    if (!cmdTemplate) {
      return { error: t('image.uploaderNotSet') };
    }
    const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
    const activeFile = win ? (windowActivePaths.get(win.id) ?? null) : null;
    const baseDir = activeFile ? dirname(activeFile) : process.cwd();

    let targetFile = '';
    let tempCreated = false;
    try {
      if (payload.dataUrl) {
        const m = /^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/.exec(payload.dataUrl);
        if (!m) return { error: t('image.invalidData') };
        const ext = m[1] === 'jpeg' ? 'jpg' : m[1].replace(/[^a-z0-9]/gi, '');
        targetFile = join(tmpdir(), `md-upload-${Date.now()}.${ext || 'png'}`);
        await writeFile(targetFile, Buffer.from(m[2], 'base64'));
        tempCreated = true;
      } else if (payload.src) {
        if (/^https?:/i.test(payload.src)) return { url: payload.src };
        targetFile = isAbsolute(payload.src) ? payload.src : resolve(baseDir, payload.src);
        // Only images leave the machine, whatever path the page asked for
        const ext = extname(targetFile).toLowerCase();
        if (!LOCAL_IMAGE_MIME[ext]) return { error: t('image.invalidData') };
        // The path is quoted into a shell command. A name that could break out of the quotes
        // (or expand a variable) is uploaded from a plainly named temporary copy instead.
        if (/["`$%\r\n]/.test(targetFile) || (process.platform !== 'win32' && targetFile.includes('\\'))) {
          const safeCopy = join(tmpdir(), `md-upload-${Date.now()}${ext}`);
          await copyFile(targetFile, safeCopy);
          targetFile = safeCopy;
          tempCreated = true;
        }
      } else {
        return { error: t('image.nothingToUpload') };
      }

      const fullCmd = cmdTemplate.includes('{path}')
        ? cmdTemplate.replace(/\{path\}/g, `"${targetFile}"`)
        : `${cmdTemplate} "${targetFile}"`;
      const { stdout, stderr } = await execAsync(fullCmd, { timeout: 30000 });
      const urlMatch = /(https?:\/\/[^\s"'<>]+)/i.exec(`${stdout}\n${stderr}`);
      if (urlMatch) {
        return { url: urlMatch[1] };
      }
      return { error: t('image.noUrlInOutput', { output: stdout.trim() || stderr.trim() }) };
    } catch (err) {
      return { error: t('image.uploadFailed', { error: err instanceof Error ? err.message : String(err) }) };
    } finally {
      if (tempCreated && targetFile) {
        await unlink(targetFile).catch(() => {});
      }
    }
  }
);

/** Absolute file path of an image `src` as written in the document (relative to the active file). */
function resolveDocImagePath(evt: Electron.IpcMainInvokeEvent, rawSrc: string): { absPath: string; baseDir: string; activeFile: string | null } {
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  const activeFile = win ? (windowActivePaths.get(win.id) ?? null) : null;
  const baseDir = activeFile ? dirname(activeFile) : process.cwd();
  let src = rawSrc.trim().replace(/^<|>$/g, '');
  const local = /[?&]path=([^&]+)/.exec(src);
  if (/^mdlocal:/i.test(src) && local) return { absPath: decodeURIComponent(local[1]), baseDir, activeFile };
  if (/^file:/i.test(src)) {
    try {
      src = decodeURIComponent(new URL(src).pathname.replace(/^\/([a-zA-Z]:)/, '$1'));
    } catch {
      src = src.replace(/^file:\/\/\/?/i, '');
    }
  } else {
    try {
      src = decodeURIComponent(src);
    } catch {
      // keep raw
    }
  }
  return { absPath: isAbsolute(src) ? src : resolve(baseDir, src), baseDir, activeFile };
}

/** Markdown `src` for an absolute image path, honouring the "relative path" image setting. */
function toDocImageSrc(absPath: string, baseDir: string, activeFile: string | null): string {
  return activeFile && cachedSettings.imageUseRelativePath ? relative(baseDir, absPath).replace(/\\/g, '/') : absPath;
}

function imageFilters(): Electron.FileFilter[] {
  return [{ name: t('filter.images'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'] }];
}

handleIpc('image:moveTo', async (evt, rawSrc: string) => {
  if (!rawSrc || /^(https?:|data:)/i.test(rawSrc)) return { error: t('image.webCannotMove') };
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  const { absPath, baseDir, activeFile } = resolveDocImagePath(evt, rawSrc);
  if (!existsSync(absPath)) return { error: t('image.notFound', { path: absPath }) };
  const opts: Electron.SaveDialogOptions = { title: t('image.moveTitle'), defaultPath: absPath, filters: imageFilters() };
  const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (res.canceled || !res.filePath) return null;
  let target = res.filePath;
  if (!extname(target)) target += extname(absPath);
  if (resolve(target) === resolve(absPath)) return null;
  try {
    await mkdir(dirname(target), { recursive: true });
    try {
      await rename(absPath, target);
    } catch {
      await copyFile(absPath, target);
      await unlink(absPath);
    }
    return { src: toDocImageSrc(target, baseDir, activeFile), absPath: target };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

handleIpc('image:saveAs', async (evt, rawSrc: string) => {
  if (!rawSrc) return null;
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  const isWeb = /^https?:/i.test(rawSrc);
  const isData = /^data:image\//i.test(rawSrc);
  const local = isWeb || isData ? null : resolveDocImagePath(evt, rawSrc);
  let defaultName = 'image.png';
  if (local) defaultName = basename(local.absPath);
  else if (isWeb) defaultName = basename(new URL(rawSrc).pathname) || 'image.png';
  const opts: Electron.SaveDialogOptions = {
    title: t('image.saveAsTitle'),
    defaultPath: join(app.getPath('pictures'), defaultName),
    filters: imageFilters()
  };
  const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (res.canceled || !res.filePath) return null;
  try {
    if (local) {
      await copyFile(local.absPath, res.filePath);
    } else if (isData) {
      const m = /^data:image\/[a-zA-Z0-9+.-]+;base64,(.+)$/.exec(rawSrc);
      if (!m) return { error: t('image.unreadableData') };
      await writeFile(res.filePath, Buffer.from(m[1], 'base64'));
    } else {
      const resp = await net.fetch(rawSrc);
      if (!resp.ok) return { error: t('image.downloadFailed', { status: resp.status }) };
      await writeFile(res.filePath, Buffer.from(await resp.arrayBuffer()));
    }
    return { filePath: res.filePath };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

interface GraphicPayload {
  svg: string;
  width: number;
  height: number;
  background?: string;
  defaultName?: string;
}

/**
 * Rasterizes an SVG (diagram / math) in a hidden offscreen window. Chromium refuses to export a
 * canvas that drew SVG with <foreignObject> (mermaid HTML labels), but capturing a page works.
 */
async function renderSvgToImage(payload: GraphicPayload, scale = 2): Promise<Electron.NativeImage> {
  const w = Math.max(1, Math.ceil(payload.width * scale));
  const h = Math.max(1, Math.ceil(payload.height * scale));
  const win = new BrowserWindow({
    show: false,
    width: w,
    height: h,
    useContentSize: true,
    frame: false,
    webPreferences: { offscreen: true, javascript: false, sandbox: true }
  });
  try {
    const bg = payload.background || 'transparent';
    const html =
      `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;overflow:hidden;background:${bg}}` +
      `svg{display:block;width:${w}px!important;height:${h}px!important;max-width:none!important}</style></head>` +
      `<body>${payload.svg}</body></html>`;
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    await new Promise((r) => setTimeout(r, 120));
    return await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h });
  } finally {
    win.destroy();
  }
}

handleIpc('graphic:copyImage', async (_evt, payload: GraphicPayload) => {
  try {
    const img = await renderSvgToImage(payload);
    if (img.isEmpty()) return { error: t('image.renderFailed') };
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(img.toPNG())], { type: 'image/png' }) })]);
    return { ok: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

handleIpc('graphic:saveAs', async (evt, payload: GraphicPayload) => {
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  const opts: Electron.SaveDialogOptions = {
    title: t('file.saveAsTitle'),
    defaultPath: join(app.getPath('pictures'), payload.defaultName || 'diagram.png'),
    filters: [
      { name: t('filter.png'), extensions: ['png'] },
      { name: t('filter.svg'), extensions: ['svg'] }
    ]
  };
  const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (res.canceled || !res.filePath) return null;
  try {
    if (/\.svg$/i.test(res.filePath)) {
      await writeFile(res.filePath, `<?xml version="1.0" encoding="UTF-8"?>\n${payload.svg}`, 'utf8');
    } else {
      const img = await renderSvgToImage(payload);
      const target = extname(res.filePath) ? res.filePath : `${res.filePath}.png`;
      await writeFile(target, img.toPNG());
    }
    return { filePath: res.filePath };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

handleIpc('image:reveal', async (evt, rawSrc: string) => {
  if (!rawSrc || /^(https?:|data:)/i.test(rawSrc)) return;
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  const activeFile = win ? (windowActivePaths.get(win.id) ?? null) : null;
  const baseDir = activeFile ? dirname(activeFile) : process.cwd();
  const absPath = isAbsolute(rawSrc) ? rawSrc : resolve(baseDir, rawSrc);
  shell.showItemInFolder(absPath);
});

handleIpc('folder:open', async (evt) => {
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  return openFolderDialog(win);
});

handleIpc('folder:refresh', async (_evt, rootPath: string) => {
  return scanDirectoryTree(rootPath);
});

handleIpc('folder:listFiles', async (_evt, rootPath: string) => {
  const files: string[] = [];
  await collectMarkdownFiles(rootPath, files);
  return files;
});

handleIpc('folder:readFile', async (evt, filePath: string) => {
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  const { text, encoding } = await readDocument(win?.id, filePath);
  if (win) {
    windowActivePaths.set(win.id, filePath);
  }
  return { filePath, content: text, encoding };
});

// ---- File operations added for extended (File menu) ----

handleIpc('file:read', async (evt, payload: { filePath: string; encoding?: string | null }) => {
  try {
    const winId = BrowserWindow.fromWebContents(evt.sender)?.id;
    const { text, encoding } = await readDocument(winId, payload.filePath, payload.encoding);
    return { filePath: payload.filePath, content: text, encoding };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

handleIpc('file:rename', async (evt, payload: { filePath: string; newName: string }) => {
  const newName = String(payload.newName ?? '').trim();
  if (!isPlainFileName(newName)) return { error: t('file.invalidFileName') };
  const win = BrowserWindow.fromWebContents(evt.sender);
  // Both paths come from the page: the file must be one this window may write
  if (!win || !(await allowPathChange(win, payload.filePath))) return { error: t('file.changeCancelled') };
  const finalName = extname(newName) ? newName : `${newName}${extname(payload.filePath) || '.md'}`;
  const target = join(dirname(payload.filePath), finalName);
  if (existsSync(target) && !(await isCaseOnlyRename(payload.filePath, target))) {
    return { error: t('file.fileExists', { name: finalName }) };
  }
  try {
    diskStates.markSelfWrite(win.id, payload.filePath);
    await rename(payload.filePath, target);
    diskStates.movePath(win.id, payload.filePath, target);
    pathGrants.movePath(win.id, payload.filePath, target);
    grantWritePath(win, target);
    // Only retarget the window when the renamed file is the one it is showing
    if (windowActivePaths.get(win.id) === payload.filePath) windowActivePaths.set(win.id, target);
    noteRecentFile(target);
    return { filePath: target };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

handleIpc('file:moveTo', async (evt, payload: { filePath: string }) => {
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  if (!win) return null;
  const res = await dialog.showSaveDialog(win, {
    title: t('file.moveToTitle'),
    defaultPath: payload.filePath,
    filters: [{ name: t('filter.markdown'), extensions: ['md', 'markdown'] }]
  });
  if (res.canceled || !res.filePath || resolve(res.filePath) === resolve(payload.filePath)) return null;
  try {
    diskStates.markSelfWrite(win.id, payload.filePath);
    try {
      await rename(payload.filePath, res.filePath);
    } catch {
      // Cross-device move: copy then delete
      await copyFile(payload.filePath, res.filePath);
      await unlink(payload.filePath);
    }
    diskStates.movePath(win.id, payload.filePath, res.filePath);
    windowActivePaths.set(win.id, res.filePath);
    grantWritePath(win, res.filePath);
    noteRecentFile(res.filePath);
    return { filePath: res.filePath };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

handleIpc('file:stat', async (_evt, filePath: string) => {
  try {
    const st = await stat(filePath);
    return { size: st.size, created: st.birthtimeMs, modified: st.mtimeMs };
  } catch {
    return null;
  }
});

handleIpc('files:watch', async (evt, paths: string[]) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (win && Array.isArray(paths)) setWatchedFiles(win, paths.filter((p) => typeof p === 'string'));
});

handleIpc('folder:watch', async (evt, rootPath: string | null) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (win) setWatchedFolder(win, typeof rootPath === 'string' && rootPath ? rootPath : null);
});

handleIpc('clipboard:write', async (_evt, payload: { text?: string }) => {
  clipboard.writeText(payload.text ?? '');
});

handleIpc('clipboard:readText', async () => clipboard.readText());

handleIpc(
  'dialog:message',
  async (evt, payload: { title: string; message: string; detail?: string; type?: 'info' | 'warning' }) => {
    const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
    const opts: Electron.MessageBoxOptions = {
      type: payload.type ?? 'info',
      title: payload.title,
      message: payload.message,
      detail: payload.detail,
      buttons: [t('dialog.ok')]
    };
    if (win) await dialog.showMessageBox(win, opts);
    else await dialog.showMessageBox(opts);
  }
);

handleIpc('state:sync', async (evt, partial: Partial<WindowUiState>) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (!win) return;
  const prev = getUiState(win);
  const next = { ...prev, ...partial };
  windowUiStates.set(win.id, next);
  if (prev.cleanView !== next.cleanView) {
    // Clean view hides the window menu bar too (Alt still shows it; shortcuts keep working).
    win.setAutoHideMenuBar(next.cleanView);
    win.setMenuBarVisibility(!next.cleanView);
  }
  if (JSON.stringify(prev) !== JSON.stringify(next) && BrowserWindow.getFocusedWindow() === win) buildMenu();
});

handleIpc('app:rendererReady', async (evt) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (win) rendererReady.add(win.id);
});

handleIpc('app:askUnsaved', async (evt, names: string[]) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  const opts: Electron.MessageBoxOptions = {
    type: 'warning',
    title: t('unsaved.title'),
    message:
      names.length === 1
        ? t('unsaved.messageOne', { name: names[0] })
        : t('unsaved.messageMany', { count: names.length }),
    detail: names.length > 1 ? names.map((n) => `• ${n}`).join('\n') : t('unsaved.detail'),
    buttons: [t('unsaved.save'), t('unsaved.dontSave'), t('dialog.cancel')],
    defaultId: 0,
    cancelId: 2,
    noLink: true
  };
  const res = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  return (['save', 'discard', 'cancel'] as const)[res.response] ?? 'cancel';
});

handleIpc('app:closeConfirmed', async (evt) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (!win) return;
  closeAllowed.add(win.id);
  win.close();
});

handleIpc('app:closeCancelled', async () => {
  isQuitting = false;
});

handleIpc('app:newWindow', async () => {
  createWindow(undefined, { blank: true });
});

handleIpc('window:openFile', async (evt, filePath: string) => {
  if (typeof filePath !== 'string' || !existsSync(filePath)) return;
  // The path comes from the page: the new window may save it without asking only when the
  // window that asked already could
  const sender = BrowserWindow.fromWebContents(evt.sender);
  createWindow(undefined, { filePath, untrusted: !sender || !mayWriteWithoutAsking(sender, filePath) });
});

// A document dropped onto a window. Sent by the preload script, which can only get a path
// from a real dropped file, so this is a user action and the file may be saved back.
ipcMain.on('file:userDropped', (evt, filePath: unknown) => {
  if (!isTrustedSender(evt) || typeof filePath !== 'string' || !isAbsolute(filePath)) return;
  if (!MARKDOWN_EXTS.has(extname(filePath).toLowerCase())) return;
  grantWritePath(BrowserWindow.fromWebContents(evt.sender), filePath);
});

// ---- Context menu support (HTML menu in the renderer) ----

handleIpc('edit:native', async (evt, cmd: string) => {
  const wc = evt.sender;
  switch (cmd) {
    case 'cut':
      wc.cut();
      break;
    case 'copy':
      wc.copy();
      break;
    case 'paste':
      wc.paste();
      break;
    case 'delete':
      wc.delete();
      break;
    case 'selectAll':
      wc.selectAll();
      break;
  }
});

handleIpc('spell:replace', async (evt, word: string) => {
  if (typeof word === 'string') evt.sender.replaceMisspelling(word);
});

handleIpc('spell:addWord', async (evt, word: string) => {
  if (typeof word === 'string' && word) evt.sender.session.addWordToSpellCheckerDictionary(word);
});

/** Dictionaries the settings page can offer, and the ones in use. */
handleIpc('spell:languages', async (evt) => {
  const ses = evt.sender.session;
  return {
    available: process.platform === 'darwin' ? [] : [...ses.availableSpellCheckerLanguages],
    active: process.platform === 'darwin' ? [] : ses.getSpellCheckerLanguages(),
    osManaged: process.platform === 'darwin'
  };
});

handleIpc('image:copyAt', async (evt, payload: { x: number; y: number }) => {
  evt.sender.copyImageAt(Math.round(payload.x), Math.round(payload.y));
});

handleIpc('fs:trash', async (evt, targetPath: string) => {
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  const name = basename(targetPath);
  const opts: Electron.MessageBoxOptions = {
    type: 'warning',
    buttons: [t('trash.delete'), t('dialog.cancel')],
    defaultId: 1,
    cancelId: 1,
    title: t('trash.title'),
    message: t('trash.confirm', { name }),
    detail: t('trash.detail')
  };
  const res = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  if (res.response !== 0) return { cancelled: true };
  try {
    if (win) diskStates.markSelfWrite(win.id, targetPath);
    await shell.trashItem(targetPath);
    return { ok: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

handleIpc('folder:createDir', async (evt, payload: { parentPath: string; name: string }) => {
  const name = String(payload.name ?? '').trim();
  if (!isPlainFileName(name)) return { error: t('file.invalidFolderName') };
  const target = join(payload.parentPath, name);
  if (!(await allowPathChange(BrowserWindow.fromWebContents(evt.sender), target))) {
    return { error: t('file.changeCancelled') };
  }
  if (existsSync(target)) return { error: t('file.nameExists', { name }) };
  try {
    await mkdir(target);
    return { dirPath: target };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

handleIpc('file:renamePath', async (evt, payload: { filePath: string; newName: string }) => {
  const newName = String(payload.newName ?? '').trim();
  if (!isPlainFileName(newName)) return { error: t('file.invalidName') };
  const win = BrowserWindow.fromWebContents(evt.sender);
  // Both paths come from the page: the item must be inside what this window may write
  if (!win || !(await allowPathChange(win, payload.filePath))) return { error: t('file.changeCancelled') };
  let isDir: boolean;
  try {
    isDir = (await stat(payload.filePath)).isDirectory();
  } catch {
    return { error: t('file.targetNotFound') };
  }
  const finalName = isDir || extname(newName) ? newName : `${newName}${extname(payload.filePath) || '.md'}`;
  const target = join(dirname(payload.filePath), finalName);
  if (resolve(target) === resolve(payload.filePath)) return { filePath: target };
  if (existsSync(target) && !(await isCaseOnlyRename(payload.filePath, target))) {
    return { error: t('file.nameExists', { name: finalName }) };
  }
  try {
    diskStates.markSelfWrite(win.id, payload.filePath);
    await rename(payload.filePath, target);
    // For a folder this also moves every open document under it, so their next save still
    // knows its encoding and what was on disk
    diskStates.movePath(win.id, payload.filePath, target);
    pathGrants.movePath(win.id, payload.filePath, target);
    if (windowActivePaths.get(win.id) === payload.filePath) windowActivePaths.set(win.id, target);
    if (!isDir) {
      grantWritePath(win, target);
      noteRecentFile(target);
    }
    return { filePath: target };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

handleIpc('file:duplicatePath', async (evt, filePath: string) => {
  if (!(await allowPathChange(BrowserWindow.fromWebContents(evt.sender), filePath))) {
    return { error: t('file.changeCancelled') };
  }
  const ext = extname(filePath);
  const stem = basename(filePath, ext);
  const dir = dirname(filePath);
  let target = join(dir, t('file.copyName', { stem, ext }));
  for (let i = 2; existsSync(target) && i < 1000; i++) target = join(dir, t('file.copyNameN', { stem, n: i, ext }));
  try {
    await copyFile(filePath, target);
    return { filePath: target };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

handleIpc('themes:list', async () => refreshUserThemes());

handleIpc('themes:read', async (_evt, name: string) => {
  if (typeof name !== 'string' || !isSafeThemeName(name)) return null;
  try {
    return await readFile(join(getThemesDir(), `${name}.css`), 'utf8');
  } catch {
    return null;
  }
});

handleIpc('folder:createFile', async (evt, payload: { dirPath: string; fileName: string }) => {
  const safeName = String(payload.fileName ?? '').trim() || `${t('file.newDocument')}.md`;
  if (!isPlainFileName(safeName)) return { error: t('file.invalidFileName') };
  const finalName = extname(safeName) ? safeName : `${safeName}.md`;
  const target = join(String(payload.dirPath ?? ''), finalName);
  const win = BrowserWindow.fromWebContents(evt.sender);
  // `dirPath` comes from the page: only inside the opened folder (or after the user confirms)
  if (!win || !(await allowPathChange(win, target))) return { error: t('file.changeCancelled') };
  try {
    // 'wx' never truncates: an existing file is opened as it is, not replaced by an empty one
    await writeFile(target, '', { encoding: 'utf8', flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }
  try {
    // Read back (also a file just created) so the first save has something to compare with
    const { text, encoding } = await readDocument(win.id, target);
    grantWritePath(win, target);
    return { filePath: target, content: text, encoding };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

handleIpc(
  'folder:search',
  async (_evt, payload: { rootPath: string; query: string; caseSensitive?: boolean; regex?: boolean }) => {
    if (!payload.query) return [] as FolderSearchHit[];
    const files: string[] = [];
    await collectMarkdownFiles(payload.rootPath, files);

    let pattern: RegExp;
    try {
      const escaped = payload.regex ? payload.query : payload.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      pattern = new RegExp(escaped, payload.caseSensitive ? '' : 'i');
    } catch {
      return [];
    }

    // A user regex runs on the main thread: bound the input per line and the total time so a
    // slow pattern cannot freeze the app for long.
    const MAX_LINE = 2000;
    const deadline = Date.now() + 4000;
    const hits: FolderSearchHit[] = [];
    for (const filePath of files) {
      if (hits.length >= 120 || Date.now() > deadline) break;
      try {
        const { text: content } = await readTextFile(filePath);
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (Date.now() > deadline) break;
          if (pattern.test(lines[i].length > MAX_LINE ? lines[i].slice(0, MAX_LINE) : lines[i])) {
            hits.push({
              filePath,
              fileName: basename(filePath),
              line: i + 1,
              preview: lines[i].trim().slice(0, 140)
            });
            if (hits.length >= 120) break;
          }
        }
      } catch {
        // Ignore unreadable file
      }
    }
    return hits;
  }
);

handleIpc('folder:reveal', async (_evt, targetPath: string) => {
  shell.showItemInFolder(targetPath);
});

/** Replaces `mdlocal://local?path=...` image URLs with self-contained data URIs (or file URLs for big files). */
async function inlineLocalImages(html: string): Promise<string> {
  const re = /mdlocal:\/\/local\/?\?path=([^"'\s)&]+)/g;
  const found = new Set<string>();
  for (const m of html.matchAll(re)) found.add(m[0]);
  let out = html;
  for (const url of found) {
    const encoded = /path=([^"'\s)&]+)/.exec(url)?.[1] ?? '';
    let abs: string;
    try {
      abs = decodeURIComponent(encoded);
    } catch {
      continue;
    }
    // Never read from another machine on behalf of document content
    if (isNetworkPath(abs) && !pathGrants.coversNetworkShare(abs)) continue;
    let replacement = pathToFileURL(abs).toString();
    try {
      const st = await stat(abs);
      const mime = LOCAL_IMAGE_MIME[extname(abs).toLowerCase()];
      if (mime && st.size <= 8 * 1024 * 1024) {
        replacement = `data:${mime};base64,${(await readFile(abs)).toString('base64')}`;
      }
    } catch {
      // Keep file URL when unreadable
    }
    out = out.split(url).join(replacement);
  }
  return out;
}

/** Tells the user an export did not produce its file (the same way a failed Pandoc export does). */
async function showExportError(win: BrowserWindow, filePath: string, err: unknown): Promise<string> {
  const msg = err instanceof Error ? err.message : String(err);
  logError('export', err);
  if (!win.isDestroyed()) {
    await dialog.showMessageBox(win, {
      type: 'warning',
      title: t('export.failedTitle'),
      message: t('export.failed', { path: filePath }),
      detail: msg,
      buttons: [t('dialog.ok')]
    });
  }
  return msg;
}

handleIpc('export:html', async (evt, payload: { title: string; html: string }) => {
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  if (!win) return null;
  const activeFile = windowActivePaths.get(win.id);
  const baseName = `${payload.title.replace(/\.[^.]+$/, '') || t('file.defaultName')}.html`;
  const result = await dialog.showSaveDialog(win, {
    defaultPath: activeFile ? join(dirname(activeFile), baseName) : baseName,
    filters: [{ name: t('filter.html'), extensions: ['html', 'htm'] }]
  });
  if (result.canceled || !result.filePath) return null;
  try {
    await writeFile(result.filePath, await inlineLocalImages(payload.html), 'utf8');
    return { filePath: result.filePath };
  } catch (err) {
    return { error: await showExportError(win, result.filePath, err) };
  }
});

handleIpc('export:pdf', async (evt, payload: { title: string }) => {
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  if (!win) return null;
  const result = await dialog.showSaveDialog(win, {
    defaultPath: (() => {
      const activeFile = windowActivePaths.get(win.id);
      const name = `${payload.title.replace(/\.[^.]+$/, '') || t('file.defaultName')}.pdf`;
      return activeFile ? join(dirname(activeFile), name) : name;
    })(),
    filters: [{ name: t('filter.pdf'), extensions: ['pdf'] }]
  });
  if (result.canceled || !result.filePath) return null;
  try {
    const pdfBuffer = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: cachedSettings.pdfPageSize,
      generateDocumentOutline: true
    });
    await writeFile(result.filePath, pdfBuffer);
    return { filePath: result.filePath };
  } catch (err) {
    return { error: await showExportError(win, result.filePath, err) };
  }
});

/** Pandoc export targets; the display name is `t('exportFormat.<format>')` (translated at use time). */
const PANDOC_FORMATS: Record<PandocExportFormat, { ext: string; target: string }> = {
  docx: { ext: 'docx', target: 'docx' },
  epub: { ext: 'epub', target: 'epub' },
  latex: { ext: 'tex', target: 'latex' },
  rtf: { ext: 'rtf', target: 'rtf' },
  odt: { ext: 'odt', target: 'odt' },
  mediawiki: { ext: 'wiki', target: 'mediawiki' }
};

handleIpc('pandoc:check', async () => {
  try {
    const { stdout } = await execFileAsync(getPandocCommand(), ['--version']);
    const firstLine = stdout.split(/\r?\n/)[0] ?? 'pandoc';
    return { available: true, version: firstLine.trim() };
  } catch {
    return { available: false };
  }
});

handleIpc(
  'export:pandoc',
  async (evt, payload: { title: string; markdown: string; format: PandocExportFormat }) => {
    const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
    if (!win) return null;
    const spec = PANDOC_FORMATS[payload.format];
    if (!spec) return { error: t('pandoc.unsupportedFormat', { format: String(payload.format) }) };
    const formatLabel = t(`exportFormat.${payload.format}` as const);

    const saveRes = await dialog.showSaveDialog(win, {
      defaultPath: `${payload.title.replace(/\.[^.]+$/, '') || t('file.defaultName')}.${spec.ext}`,
      filters: [{ name: formatLabel, extensions: [spec.ext] }]
    });
    if (saveRes.canceled || !saveRes.filePath) return null;

    const activeFile = windowActivePaths.get(win.id) ?? null;
    const resourceDir = activeFile ? dirname(activeFile) : process.cwd();
    const tempMd = join(tmpdir(), `md-export-${Date.now()}.md`);
    try {
      await writeFile(tempMd, payload.markdown, 'utf8');
      await execFileAsync(
        getPandocCommand(),
        [
          tempMd,
          '-f',
          'gfm+tex_math_dollars+yaml_metadata_block',
          '-t',
          spec.target,
          '--standalone',
          `--resource-path=${resourceDir}`,
          '-o',
          saveRes.filePath
        ],
        { maxBuffer: 20 * 1024 * 1024 }
      );
      return { filePath: saveRes.filePath };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await dialog.showMessageBox(win, {
        type: 'warning',
        title: t('pandoc.exportFailedTitle'),
        message: t('pandoc.exportRequired', { format: formatLabel }),
        detail: t('pandoc.installHint', { error: msg }),
        buttons: [t('dialog.ok')]
      });
      return { error: msg };
    } finally {
      await unlink(tempMd).catch(() => {});
    }
  }
);

handleIpc('import:pandoc', async (evt) => {
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  return importDocumentWithPandoc(win);
});

handleIpc('settings:get', async () => {
  return cachedSettings;
});

handleIpc('settings:save', async (evt, next: Partial<AppSettings>) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  const saved = await saveUserSettings(await confirmCommandSettings(win, { ...next }));
  // The window that saved applies the result itself; the others have to be told
  for (const other of BrowserWindow.getAllWindows()) {
    if (other !== win && !other.isDestroyed()) other.webContents.send('menu:settingsUpdated', saved);
  }
  return saved;
});

handleIpc('settings:openFile', async () => {
  const settingsPath = getSettingsPath();
  try {
    await stat(settingsPath);
  } catch {
    // A file that exists but could not be read must not be replaced by the defaults
    if (!settingsFile.unreadable) {
      await mkdir(dirname(settingsPath), { recursive: true });
      await writeFile(settingsPath, JSON.stringify(cachedSettings, null, 2), 'utf8');
    }
  }
  shell.showItemInFolder(settingsPath);
  return settingsPath;
});

handleIpc('help:openGuide', async (_evt, guideId: string) => {
  if (isHelpGuideId(guideId)) {
    openHelpGuideWindow(guideId);
  }
});

handleIpc('help:showAbout', async () => {
  showAboutDialog();
});

const LOCAL_IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif'
};

app.whenReady().then(async () => {
  protocol.handle('mdlocal', async (request) => {
    try {
      const url = new URL(request.url);
      const targetPath = url.searchParams.get('path') ?? '';
      if (!targetPath) return new Response('Missing path', { status: 400 });
      const ext = extname(targetPath).toLowerCase();
      // Images only: this scheme must never become a way to read arbitrary local files
      const mime = LOCAL_IMAGE_MIME[ext];
      if (!mime || !isAbsolute(targetPath)) return new Response('Forbidden', { status: 403 });
      // A network path is only read on a share the user already opened a document or folder on
      if (isNetworkPath(targetPath) && !pathGrants.coversNetworkShare(targetPath)) {
        return new Response('Forbidden', { status: 403 });
      }
      const bytes = await readFile(targetPath);
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          'content-type': mime,
          'x-content-type-options': 'nosniff',
          // An SVG opened as a document (not as an <img>) must not run script
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox"
        }
      });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') logError('mdlocal', err);
      return new Response('Invalid local asset', { status: 404 });
    }
  });
  // Documents can embed remote frames; nothing in them gets camera, location, notifications...
  const PAGE_PERMISSIONS = new Set(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const fromApp = details.isMainFrame || permission === 'fullscreen';
    callback(fromApp && PAGE_PERMISSIONS.has(permission));
  });
  await loadUserSettings();
  setLocale(resolveSettingsLocale());
  await loadRecentFiles();
  await loadRecentFolders();
  await refreshUserThemes();
  buildMenu();
  // macOS delivers Finder double-clicks as `open-file` events (queued until now), not argv.
  const launchFiles = [...new Set([...extractFileArgs(process.argv), ...pendingOpenFiles.splice(0)])];
  appStarted = true;
  if (launchFiles.length > 0) {
    launchFiles.forEach((filePath, i) => {
      const win = createWindow(undefined, { filePath });
      if (i === 0) mainWindow = win;
    });
  } else {
    mainWindow = createWindow();
  }
  warnAboutSettingsBackup();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
    }
  });
});

/**
 * Files passed on the command line (double-click on an associated .md file in Explorer,
 * "Open with", or `MarkdownEditor.exe notes.md`). Skips Electron/Chromium switches and,
 * in development, the app path argument.
 */
function extractFileArgs(argv: readonly string[]): string[] {
  const args = argv.slice(app.isPackaged ? 1 : 2);
  return args
    .filter((a) => a && !a.startsWith('-') && MARKDOWN_EXTS.has(extname(a).toLowerCase()))
    .map((a) => resolve(a))
    .filter((a) => existsSync(a));
}

/** Opens a file in the running app: a new tab of the focused window, or a new window. */
function openFileInRunningApp(filePath: string): void {
  const target = getTargetWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
  if (target && rendererReady.has(target.id)) {
    if (target.isMinimized()) target.restore();
    target.focus();
    void openPathInWindow(target, filePath);
  } else {
    const win = createWindow(undefined, { filePath });
    if (!mainWindow || mainWindow.isDestroyed()) mainWindow = win;
  }
}

/** Files macOS asked to open before the app was ready (see `open-file` below). */
const pendingOpenFiles: string[] = [];
let appStarted = false;

// macOS: double-click / "Open With" in Finder or a drop on the Dock icon. Registered at startup
// because the event can fire before `ready` when the app is launched by opening a file.
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (!MARKDOWN_EXTS.has(extname(filePath).toLowerCase())) return;
  if (appStarted) openFileInRunningApp(filePath);
  else pendingOpenFiles.push(filePath);
});

// Single instance: a second launch (e.g. double-clicking another .md file) opens it in the
// running app instead of starting a new process.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const files = extractFileArgs(argv);
    if (files.length === 0) {
      const target = getTargetWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
      if (target) {
        if (target.isMinimized()) target.restore();
        target.focus();
      } else {
        mainWindow = createWindow();
      }
      return;
    }
    for (const filePath of files) openFileInRunningApp(filePath);
  });
}

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
