/**
 * @fileoverview IPC for the folder sidebar: opening, scanning, searching, watching and creating in folders.
 */

import { BrowserWindow, shell } from 'electron';
import { existsSync } from 'fs';
import { mkdir, writeFile } from 'fs/promises';
import { basename, dirname, extname, join } from 'path';
import { t } from '../../shared/i18n';
import { isPlainFileName, normalizeFsPath } from '../pathPolicy';
import { handleIpc, pathGrants, grantWritePath, grantFolder, isKnownFolder, allowPathChange } from '../security';
import { getTargetWindow } from '../windows';
import {
  type FolderSearchHit,
  scanDirectoryTree,
  collectMarkdownFiles,
  readTextFile,
  readDocument,
  openFolderDialog,
  noteRecentFolder
} from '../documents';
import { setWatchedFolder } from '../watchers';
import { state } from '../state';

export function registerFolderIpc(): void {
  handleIpc('folders:recent', async () => {
    const alive: string[] = [];
    for (const p of state.recentFolders) {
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
      state.windowActivePaths.set(win.id, filePath);
    }
    return { filePath, content: text, encoding };
  });

  handleIpc('folder:watch', async (evt, rootPath: string | null) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (win) setWatchedFolder(win, typeof rootPath === 'string' && rootPath ? rootPath : null);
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
}
