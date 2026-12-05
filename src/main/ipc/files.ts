/**
 * @fileoverview IPC for documents: open, save, read, rename, move, duplicate, trash and watch.
 */

import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { existsSync } from 'fs';
import { copyFile, rename, stat, unlink } from 'fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'path';
import { t } from '../../shared/i18n';
import { encodeText } from '../../shared/textEncoding';
import { hashBytes, writeFileAtomic } from '../fsSafe';
import { logError } from '../log';
import { isPlainFileName, moveIntoDirTarget } from '../pathPolicy';
import {
  isTrustedSender,
  handleIpc,
  pathGrants,
  grantWritePath,
  mayWriteWithoutAsking,
  confirmUnknownWrite,
  allowPathChange
} from '../security';
import { windowTitle, getTargetWindow, createWindow } from '../windows';
import {
  MARKDOWN_EXTS,
  diskStates,
  readDiskState,
  readDocument,
  changedOnDiskSince,
  noteRecentFile,
  openMarkdownDialog
} from '../documents';
import { setWatchedFiles } from '../watchers';
import { state } from '../state';
import { recordSavedVersion, seedVersionHistory } from './history';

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

export function registerFileIpc(): void {
  handleIpc('file:open', async (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
    return openMarkdownDialog(win);
  });

  handleIpc(
    'file:save',
    async (evt, payload: { content: string; filePath?: string | null; saveAs?: boolean; background?: boolean }) => {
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
      if (state.cachedSettings.insertFinalNewline && !outContent.endsWith('\n')) {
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

      // Replacing a document for the first time: keep what was on disk as its first version
      if (!pickedInDialog || known) await seedVersionHistory(targetPath, known?.encoding);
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
      state.windowActivePaths.set(win.id, targetPath);
      win.setTitle(windowTitle(basename(targetPath)));
      noteRecentFile(targetPath);
      void recordSavedVersion(targetPath, outContent);
      return { filePath: targetPath, encoding: usedEncoding, encodingFallback: usedEncoding !== wantedEncoding };
    }
  );

  handleIpc('file:setWindowContext', async (evt, payload: { title: string; filePath: string | null }) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (!win) return;
    const prev = state.windowActivePaths.get(win.id) ?? null;
    state.windowActivePaths.set(win.id, payload.filePath);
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
      if (state.windowActivePaths.get(win.id) === payload.filePath) state.windowActivePaths.set(win.id, target);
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
      state.windowActivePaths.set(win.id, res.filePath);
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
    if (win && Array.isArray(paths))
      setWatchedFiles(
        win,
        paths.filter((p) => typeof p === 'string')
      );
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
      if (state.windowActivePaths.get(win.id) === payload.filePath) state.windowActivePaths.set(win.id, target);
      if (!isDir) {
        grantWritePath(win, target);
        noteRecentFile(target);
      }
      return { filePath: target };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // Sidebar drag and drop: moves a file or folder into another folder, keeping its name
  handleIpc('file:movePathInto', async (evt, payload: { srcPath: string; destDir: string }) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    const srcPath = payload?.srcPath;
    const destDir = payload?.destDir;
    if (typeof srcPath !== 'string' || typeof destDir !== 'string') return { error: t('file.changeCancelled') };
    const plan = moveIntoDirTarget(srcPath, destDir);
    if ('refused' in plan) return plan.refused === 'same' ? { filePath: srcPath } : { error: t('file.moveIntoSelf') };
    // Both ends come from the page: each must be inside what this window may change
    if (!win || !(await allowPathChange(win, srcPath)) || !(await allowPathChange(win, destDir))) {
      return { error: t('file.changeCancelled') };
    }
    let isDir: boolean;
    try {
      isDir = (await stat(srcPath)).isDirectory();
      if (!(await stat(destDir)).isDirectory()) return { error: t('file.targetNotFound') };
    } catch {
      return { error: t('file.targetNotFound') };
    }
    const target = plan.target;
    if (existsSync(target)) return { error: t('file.nameExists', { name: basename(target) }) };
    try {
      diskStates.markSelfWrite(win.id, srcPath);
      await rename(srcPath, target);
      diskStates.movePath(win.id, srcPath, target);
      pathGrants.movePath(win.id, srcPath, target);
      if (state.windowActivePaths.get(win.id) === srcPath) state.windowActivePaths.set(win.id, target);
      if (!isDir) grantWritePath(win, target);
      return { filePath: target };
    } catch (err) {
      // Another drive (EXDEV) or a locked file: nothing was moved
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
}
