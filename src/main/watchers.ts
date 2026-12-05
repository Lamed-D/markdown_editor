/**
 * @fileoverview Watching open files and the open folder for changes made outside the app.
 */

import { BrowserWindow } from 'electron';
import { watch, type FSWatcher } from 'fs';
import { stat } from 'fs/promises';
import { extname } from 'path';
import { logError } from './log';
import { MARKDOWN_EXTS, SKIP_DIRS, diskStates } from './documents';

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

export function setWatchedFiles(win: BrowserWindow, paths: string[]): void {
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

export function setWatchedFolder(win: BrowserWindow, root: string | null): void {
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

export function disposeWindowWatchers(winId: number): void {
  closeFolderWatcher(winId);
  const perWin = fileWatchers.get(winId);
  if (!perWin) return;
  for (const w of perWin.values()) w.close();
  fileWatchers.delete(winId);
}
