/**
 * @fileoverview IPC for images and rendered graphics: resolving, copying, uploading, moving and saving.
 */

import { app, BrowserWindow, clipboard, ClipboardItem, dialog, net, shell } from 'electron';
import { exec } from 'child_process';
import { existsSync } from 'fs';
import { copyFile, mkdir, rename, stat, unlink, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'path';
import { promisify } from 'util';
import { t } from '../../shared/i18n';
import { isNetworkPathAllowed, plainImageFileName, resolveImageCopyDir } from '../pathPolicy';
import { handleIpc, pathGrants } from '../security';
import { getTargetWindow } from '../windows';
import { LOCAL_IMAGE_MIME } from '../mdlocal';
import { state } from '../state';

const execAsync = promisify(exec);

/** What a refused image source resolves to: an `mdlocal` URL without a path, which never loads. */
const BLOCKED_IMAGE_SRC = 'mdlocal://blocked';

/** Absolute file path of an image `src` as written in the document (relative to the active file). */
function resolveDocImagePath(
  evt: Electron.IpcMainInvokeEvent,
  rawSrc: string
): { absPath: string; baseDir: string; activeFile: string | null } {
  const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
  const activeFile = win ? (state.windowActivePaths.get(win.id) ?? null) : null;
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
  return activeFile && state.cachedSettings.imageUseRelativePath
    ? relative(baseDir, absPath).replace(/\\/g, '/')
    : absPath;
}

function imageFilters(): Electron.FileFilter[] {
  return [{ name: t('filter.images'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'] }];
}

export interface GraphicPayload {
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
export async function renderSvgToImage(payload: GraphicPayload, scale = 2): Promise<Electron.NativeImage> {
  // Stay within what a GPU texture can hold for very large graphics.
  const fit = Math.min(scale, 8000 / Math.max(1, payload.width), 8000 / Math.max(1, payload.height));
  const w = Math.max(1, Math.ceil(payload.width * fit));
  const h = Math.max(1, Math.ceil(payload.height * fit));
  const win = new BrowserWindow({
    show: false,
    width: 100,
    height: 100,
    useContentSize: true,
    frame: false,
    // A window created larger than the screen is shrunk to it, which cut off the right or bottom
    // of wide diagrams; growing it afterwards with this flag keeps the full size.
    enableLargerThanScreen: true,
    webPreferences: { offscreen: true, javascript: false, sandbox: true }
  });
  win.setBounds({ x: 0, y: 0, width: w, height: h });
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

export function registerImageIpc(): void {
  handleIpc(
    'file:resolveImageSrc',
    async (evt, rawSrc: string, rootUrl?: string | null, baseFilePath?: string | null) => {
      if (!rawSrc) return '';
      const cleaned = rawSrc.trim().replace(/^<|>$/g, '');
      if (/^(https?:|data:|blob:|mdlocal:)/i.test(cleaned)) return cleaned;

      const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
      const filePath = baseFilePath ?? (win ? (state.windowActivePaths.get(win.id) ?? null) : null);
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
    async (evt, payload: { src?: string; dataUrl?: string; fileName?: string; targetFolder?: string }) => {
      const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
      const activeFile = win ? (state.windowActivePaths.get(win.id) ?? null) : null;
      const baseDir = activeFile ? dirname(activeFile) : app.getPath('pictures');
      // `targetFolder` and `fileName` come from the page (front matter, alt text): the folder is
      // followed only inside the document's folder or the opened folder, the name is made plain
      const destDir = resolveImageCopyDir({
        requested: typeof payload.targetFolder === 'string' ? payload.targetFolder : null,
        configured: state.cachedSettings.imageCopyFolder,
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

      const rel =
        activeFile && state.cachedSettings.imageUseRelativePath
          ? relative(baseDir, destPath).replace(/\\/g, '/')
          : destPath;
      return { src: rel, absPath: destPath };
    }
  );

  handleIpc('image:upload', async (evt, payload: { src?: string; dataUrl?: string; fileName?: string }) => {
    const cmdTemplate = state.cachedSettings.imageUploadCommand.trim();
    if (!cmdTemplate) {
      return { error: t('image.uploaderNotSet') };
    }
    const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
    const activeFile = win ? (state.windowActivePaths.get(win.id) ?? null) : null;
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
  });

  handleIpc('image:moveTo', async (evt, rawSrc: string) => {
    if (!rawSrc || /^(https?:|data:)/i.test(rawSrc)) return { error: t('image.webCannotMove') };
    const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
    const { absPath, baseDir, activeFile } = resolveDocImagePath(evt, rawSrc);
    if (!existsSync(absPath)) return { error: t('image.notFound', { path: absPath }) };
    const opts: Electron.SaveDialogOptions = {
      title: t('image.moveTitle'),
      defaultPath: absPath,
      filters: imageFilters()
    };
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

  handleIpc('graphic:copyImage', async (_evt, payload: GraphicPayload) => {
    try {
      const img = await renderSvgToImage(payload);
      if (img.isEmpty()) return { error: t('image.renderFailed') };
      await clipboard.write([
        new ClipboardItem({ 'image/png': new Blob([new Uint8Array(img.toPNG())], { type: 'image/png' }) })
      ]);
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
    const activeFile = win ? (state.windowActivePaths.get(win.id) ?? null) : null;
    const baseDir = activeFile ? dirname(activeFile) : process.cwd();
    const absPath = isAbsolute(rawSrc) ? rawSrc : resolve(baseDir, rawSrc);
    shell.showItemInFolder(absPath);
  });

  handleIpc('image:copyAt', async (evt, payload: { x: number; y: number }) => {
    evt.sender.copyImageAt(Math.round(payload.x), Math.round(payload.y));
  });
}
