/**
 * @fileoverview Reading documents and folder trees, per-window disk state, recent files and folders,
 * open dialogs, `openPathInWindow` and bundled read-only docs.
 */

import { app, BrowserWindow, dialog } from 'electron';
import { mkdir, readdir, readFile, stat } from 'fs/promises';
import { basename, dirname, extname, join } from 'path';
import { DOCUMENT_EXTS } from '../shared/fileView';
import { t } from '../shared/i18n';
import { pushRecentPath } from '../shared/settings';
import { decodeTextBuffer, hasByteOrderMark } from '../shared/textEncoding';
import { WindowDiskStates, type DiskState } from './diskState';
import { hashBytes, writeFileAtomic } from './fsSafe';
import { logError } from './log';
import { grantWritePath, grantFolder } from './security';
import { windowTitle, getTargetWindow, createWindow, sendAction } from './windows';
import { buildMenu } from './menu';
import { state } from './state';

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

export const MARKDOWN_EXTS = DOCUMENT_EXTS;

export const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', 'dist', 'out', '.vite']);

export async function scanDirectoryTree(dirPath: string, depth = 0, counter = { count: 0 }): Promise<FileTreeNode[]> {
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
      nodes.push({
        name: entry.name,
        path: fullPath,
        isDirectory: true,
        children,
        mtimeMs: newest,
        birthtimeMs: created
      });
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

export async function collectMarkdownFiles(dirPath: string, out: string[], depth = 0): Promise<void> {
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

export async function readTextFile(
  filePath: string,
  encoding?: string | null
): Promise<{ text: string; encoding: string }> {
  const buf = await readFile(filePath);
  return decodeTextBuffer(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), encoding);
}

export const diskStates = new WindowDiskStates();

/** Current state of a file on disk, or null when it is missing or cannot be read. */
export async function readDiskState(filePath: string): Promise<DiskState | null> {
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
export async function readDocument(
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
export async function changedOnDiskSince(filePath: string, known: DiskState): Promise<boolean> {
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

function getRecentPath(): string {
  return join(app.getPath('userData'), 'recent.json');
}

export async function loadRecentFiles(): Promise<void> {
  try {
    const raw = JSON.parse(await readFile(getRecentPath(), 'utf8')) as unknown;
    state.recentFiles = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string').slice(0, 20) : [];
  } catch {
    state.recentFiles = [];
  }
}

async function persistRecentFiles(): Promise<void> {
  try {
    await mkdir(dirname(getRecentPath()), { recursive: true });
    await writeFileAtomic(getRecentPath(), JSON.stringify(state.recentFiles, null, 2));
  } catch (err) {
    logError('recent:save', err);
  }
}

export function noteRecentFile(filePath: string | null | undefined): void {
  if (!filePath) return;
  const next = pushRecentPath(state.recentFiles, filePath);
  if (next[0] === state.recentFiles[0] && next.length === state.recentFiles.length) return;
  state.recentFiles = next;
  try {
    app.addRecentDocument(filePath);
  } catch {
    // Not supported on this platform
  }
  void persistRecentFiles();
  buildMenu();
}

export async function clearRecentFiles(): Promise<void> {
  state.recentFiles = [];
  try {
    app.clearRecentDocuments();
  } catch {
    // Not supported on this platform
  }
  await persistRecentFiles();
  buildMenu();
}

export function showOpenError(
  win: BrowserWindow,
  filePath: string,
  err: unknown
): Promise<Electron.MessageBoxReturnValue> {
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
export async function openPathInWindow(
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
    state.windowActivePaths.set(win.id, filePath);
    if (trusted) {
      grantWritePath(win, filePath);
      noteRecentFile(filePath);
    }
    win.webContents.send('menu:opened', { filePath, content: text, encoding: used });
  } catch (err) {
    // Only a file that is gone leaves the list; a locked file or an offline drive comes back
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      state.recentFiles = state.recentFiles.filter((p) => p !== filePath);
      void persistRecentFiles();
      buildMenu();
    } else {
      logError('file:open', err);
    }
    void showOpenError(win, filePath, err);
  }
}

// ---------------------------------------------------------------------------
// Bundled docs (CHANGELOG, docs/*.md) opened as read-only tabs
// ---------------------------------------------------------------------------

export async function openBundledDoc(relPath: string, title: string): Promise<void> {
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

export async function openMarkdownDialog(
  targetWin: BrowserWindow | null
): Promise<{ filePath: string; content: string; encoding: string } | null> {
  if (!targetWin) return null;
  const activePath = state.windowActivePaths.get(targetWin.id);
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
  state.windowActivePaths.set(targetWin.id, filePath);
  grantWritePath(targetWin, filePath);
  targetWin.setTitle(windowTitle(basename(filePath)));
  noteRecentFile(filePath);
  return { filePath, content: text, encoding };
}

export async function openFolderDialog(
  targetWin: BrowserWindow | null
): Promise<{ rootPath: string; tree: FileTreeNode[] } | null> {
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

function getRecentFoldersPath(): string {
  return join(app.getPath('userData'), 'recent-folders.json');
}

export async function loadRecentFolders(): Promise<void> {
  try {
    const raw = JSON.parse(await readFile(getRecentFoldersPath(), 'utf8')) as unknown;
    state.recentFolders = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string').slice(0, 12) : [];
  } catch {
    state.recentFolders = [];
  }
}

export function noteRecentFolder(dirPath: string): void {
  state.recentFolders = pushRecentPath(state.recentFolders, dirPath, 12);
  void (async () => {
    try {
      await mkdir(dirname(getRecentFoldersPath()), { recursive: true });
      await writeFileAtomic(getRecentFoldersPath(), JSON.stringify(state.recentFolders, null, 2));
    } catch (err) {
      logError('state.recentFolders:save', err);
    }
  })();
}
