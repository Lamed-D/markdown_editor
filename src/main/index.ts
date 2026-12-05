/**
 * @fileoverview Electron main process managing BrowserWindows, localized (ko/en) native menus,
 * `conf.user.json` settings & shortcut overrides, Chromium Hunspell spellchecker,
 * file/folder tree IPC, image copy/upload via Node, HTML/PDF/Pandoc export & import,
 * and Help Guide windows.
 */

// Must come first: fixes the userData folder before any module reads it
import './bootstrap';
import { app, BrowserWindow, session } from 'electron';
import { existsSync } from 'fs';
import { extname, resolve } from 'path';
import { setLocale } from '../shared/i18n';
import { loadUserSettings, warnAboutSettingsBackup, resolveSettingsLocale } from './appSettings';
import { getTargetWindow, createWindow } from './windows';
import { buildMenu } from './menu';
import { MARKDOWN_EXTS, loadRecentFiles, openPathInWindow, loadRecentFolders } from './documents';
import { refreshUserThemes } from './themes';
import { registerMdlocalProtocol } from './mdlocal';
import { registerSettingsIpc } from './ipc/settings';
import { registerFolderIpc } from './ipc/folders';
import { registerFileIpc } from './ipc/files';
import { registerImageIpc } from './ipc/images';
import { registerEditIpc } from './ipc/edit';
import { registerAppIpc } from './ipc/app';
import { registerExportIpc } from './ipc/export';
import { registerHistoryIpc } from './ipc/history';
import { scheduledUpdateCheck } from './updates';
import { state } from './state';

export type { FileTreeNode, FolderSearchHit } from './documents';
export type { PandocExportFormat } from './ipc/export';
export type { ContextMenuPayload, WindowUiState } from './windows';

// Handlers are registered before the first window loads (in the original order)
registerSettingsIpc();
registerFolderIpc();
registerFileIpc();
registerImageIpc();
registerEditIpc();
registerAppIpc();
registerExportIpc();
registerHistoryIpc();

app.whenReady().then(async () => {
  registerMdlocalProtocol();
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
      if (i === 0) state.mainWindow = win;
    });
  } else {
    state.mainWindow = createWindow();
  }
  warnAboutSettingsBackup();
  // After the window is up, so a slow network never delays startup
  setTimeout(() => void scheduledUpdateCheck(), 5000);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      state.mainWindow = createWindow();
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
  if (target && state.rendererReady.has(target.id)) {
    if (target.isMinimized()) target.restore();
    target.focus();
    void openPathInWindow(target, filePath);
  } else {
    const win = createWindow(undefined, { filePath });
    if (!state.mainWindow || state.mainWindow.isDestroyed()) state.mainWindow = win;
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
        state.mainWindow = createWindow();
      }
      return;
    }
    for (const filePath of files) openFileInRunningApp(filePath);
  });
}

app.on('before-quit', () => {
  state.isQuitting = true;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
