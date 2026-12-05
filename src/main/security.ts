/**
 * @fileoverview IPC trust boundary (`isTrustedSender`, `handleIpc`) and the write-permission checks: path
 * grants per window and the native confirmations for unknown paths and command settings.
 */

import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { isAbsolute, join } from 'path';
import { fileURLToPath } from 'url';
import { t } from '../shared/i18n';
import type { AppSettings } from '../shared/settings';
import { isInsideDir, normalizeFsPath, PathGrants } from './pathPolicy';
import { state } from './state';

// ---------------------------------------------------------------------------
// IPC trust boundary
// ---------------------------------------------------------------------------
// Documents are untrusted input. Only the app's own page, in the top frame, may talk to the
// main process; an embedded frame or a window navigated elsewhere gets nothing.

export function isTrustedSender(evt: Pick<IpcMainInvokeEvent, 'senderFrame' | 'sender'>): boolean {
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

/** `ipcMain.handle` that rejects calls from anything but the app's own top-level page. */
export function handleIpc(channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void {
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
export const pathGrants = new PathGrants();

export function grantWritePath(win: BrowserWindow | null | undefined, filePath: string): void {
  if (win) pathGrants.grantFile(win.id, filePath);
}

export function grantFolder(win: BrowserWindow | null | undefined, dirPath: string): void {
  if (win) pathGrants.grantFolder(win.id, dirPath);
}

export function isKnownFolder(win: BrowserWindow, dirPath: string): boolean {
  if (pathGrants.hasFolder(win.id, dirPath)) return true;
  const key = normalizeFsPath(dirPath);
  return state.recentFolders.some((root) => normalizeFsPath(root) === key);
}

export function mayWriteWithoutAsking(win: BrowserWindow, filePath: string): boolean {
  if (pathGrants.isGranted(win.id, filePath)) return true;
  const key = normalizeFsPath(filePath);
  if (state.recentFiles.some((p) => normalizeFsPath(p) === key)) return true;
  return state.recentFolders.some((root) => isInsideDir(key, root));
}

export async function confirmUnknownWrite(win: BrowserWindow, filePath: string): Promise<boolean> {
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
export async function allowPathChange(win: BrowserWindow | null, targetPath: string): Promise<boolean> {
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

export async function confirmCommandSettings(
  win: BrowserWindow | null,
  next: Partial<AppSettings>
): Promise<Partial<AppSettings>> {
  const changed = COMMAND_SETTING_KEYS.filter((key) => {
    const value = next[key];
    return typeof value === 'string' && value.trim() !== '' && value.trim() !== state.cachedSettings[key].trim();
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
