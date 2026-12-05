/**
 * @fileoverview Window creation, app icon and taskbar identity, help guide and About windows, the
 * unsaved-changes close guard, per-window UI state and sending actions to the focused window.
 */

import { app, BrowserWindow, dialog, shell } from 'electron';
import { existsSync } from 'fs';
import { join } from 'path';
import { getHelpGuide, type HelpGuideId } from '../shared/helpGuides';
import { getLocale, t } from '../shared/i18n';
import type { LineEnding } from '../shared/settings';
import { pathGrants } from './security';
import { applySpellcheckerState } from './appSettings';
import { buildMenu } from './menu';
import { diskStates, openPathInWindow } from './documents';
import { disposeWindowWatchers } from './watchers';
import { state } from './state';

/** Window title in the current UI language: "<name> - Markdown Editor", or the app name alone. */
export function windowTitle(name?: string | null): string {
  return name ? t('app.windowTitle', { name }) : t('app.title');
}

/**
 * After a UI language switch: retitle windows (help guides get their translated title; other
 * windows swap the app-name suffix until the renderer reports its title again) and tell every
 * renderer to reload its UI strings.
 */
export function notifyLocaleChanged(prevAppTitle: string): void {
  const guideByWindow = new Map<number, HelpGuideId>();
  for (const [id, w] of state.helpWindows) if (!w.isDestroyed()) guideByWindow.set(w.id, id);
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

export function getTargetWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? state.mainWindow;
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

export function createWindow(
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

  state.windowActivePaths.set(win.id, null);
  state.windowUiStates.set(win.id, {
    ...DEFAULT_UI_STATE,
    statusBar: state.cachedSettings.showStatusBar,
    toolbar: state.cachedSettings.showToolbar,
    tabBar: state.cachedSettings.showTabBar,
    lineEnding: state.cachedSettings.defaultLineEnding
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
    state.windowActivePaths.delete(win.id);
    state.windowUiStates.delete(win.id);
    pathGrants.dropWindow(win.id);
    diskStates.dropWindow(win.id);
    state.closeAllowed.delete(win.id);
    state.rendererReady.delete(win.id);
    disposeWindowWatchers(win.id);
    if (guideId && state.helpWindows.get(guideId) === win) {
      state.helpWindows.delete(guideId);
    }
    if (state.mainWindow === win) {
      state.mainWindow = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w !== win) ?? null;
    }
    // The close guard cancelled the quit to ask about unsaved work: resume it. This continues
    // through the remaining windows (each asks in turn) and, once the last one is gone, ends
    // the app, which on macOS does not happen by itself when the last window closes.
    if (state.isQuitting) setTimeout(() => app.quit(), 0);
  });

  if (!state.mainWindow && !guideId) {
    state.mainWindow = win;
  }

  return win;
}

export function openHelpGuideWindow(guideId: HelpGuideId): void {
  const existing = state.helpWindows.get(guideId);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return;
  }
  const win = createWindow(guideId);
  state.helpWindows.set(guideId, win);
}

export function showAboutDialog(): void {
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

export function sendMenuAction(channel: string, ...args: unknown[]): void {
  getTargetWindow()?.webContents.send(channel, ...args);
}

// ---------------------------------------------------------------------------
// Unsaved-changes guard on window close / app quit
// ---------------------------------------------------------------------------

function installCloseGuard(win: BrowserWindow): void {
  win.on('close', (event) => {
    if (state.closeAllowed.has(win.id)) return;
    // If the page never finished booting or crashed, never trap the user
    if (!state.rendererReady.has(win.id) || win.webContents.isCrashed()) return;
    event.preventDefault();
    win.webContents.send('app:queryClose');
  });
  win.webContents.on('render-process-gone', () => state.rendererReady.delete(win.id));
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

export function getUiState(win: BrowserWindow | null): WindowUiState {
  return (win && state.windowUiStates.get(win.id)) || { ...DEFAULT_UI_STATE };
}

/** Sends a generic editor action (handled by the renderer's action dispatcher). */
export function sendAction(action: string, arg?: unknown): void {
  getTargetWindow()?.webContents.send('menu:action', action, arg);
}
