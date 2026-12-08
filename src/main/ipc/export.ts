/**
 * @fileoverview IPC for HTML, PDF and Pandoc export and Pandoc import.
 */

import { BrowserWindow, dialog, shell } from 'electron';
import { readFile, stat, unlink, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { dirname, extname, join } from 'path';
import { pathToFileURL } from 'url';
import { t } from '../../shared/i18n';
import { logError } from '../log';
import { isNetworkPath } from '../pathPolicy';
import { handleIpc, pathGrants } from '../security';
import { getTargetWindow } from '../windows';
import { execFileAsync, getPandocCommand, importDocumentWithPandoc } from '../pandoc';
import { LOCAL_IMAGE_MIME } from '../mdlocal';
import { state } from '../state';
import { normalizeExportOptions, type ExportDoc } from '../../shared/exportModel';
import { buildDocx, type DocxAssets } from '../export/docxBuilder';
import { createDocxAssets } from '../export/assets';
import { renderPdf } from '../export/pdfExport';
import { cancelExport, countDocxAssets, startExportProgress } from '../export/progress';

export type PandocExportFormat = 'docx' | 'epub' | 'latex' | 'rtf' | 'mediawiki' | 'odt';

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

/** Default save path: the document's folder (when saved) and its name with `ext`. */
function defaultExportPath(win: BrowserWindow, title: string, ext: string): string {
  const activeFile = state.windowActivePaths.get(win.id);
  const name = `${title.replace(/\.[^.]+$/, '') || t('file.defaultName')}.${ext}`;
  return activeFile ? join(dirname(activeFile), name) : name;
}

/** Files this session exported: the only ones `export:open` opens. */
const exportedFiles = new Set<string>();

function exported(filePath: string): { filePath: string } {
  exportedFiles.add(filePath);
  return { filePath };
}

/** Pandoc export targets; the display name is `t('exportFormat.<format>')` (translated at use time). */
const PANDOC_FORMATS: Record<PandocExportFormat, { ext: string; target: string }> = {
  docx: { ext: 'docx', target: 'docx' },
  epub: { ext: 'epub', target: 'epub' },
  latex: { ext: 'tex', target: 'latex' },
  rtf: { ext: 'rtf', target: 'rtf' },
  odt: { ext: 'odt', target: 'odt' },
  mediawiki: { ext: 'wiki', target: 'mediawiki' }
};

export function registerExportIpc(): void {
  handleIpc('export:html', async (evt, payload: { title: string; html: string }) => {
    const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
    if (!win) return null;
    const progress = startExportProgress(win, evt.sender);
    try {
      progress.step('save');
      const result = await dialog.showSaveDialog(win, {
        defaultPath: defaultExportPath(win, payload.title, 'html'),
        filters: [{ name: t('filter.html'), extensions: ['html', 'htm'] }]
      });
      if (result.canceled || !result.filePath) return null;
      try {
        progress.step('write');
        const html = await inlineLocalImages(payload.html);
        if (progress.cancelled) return { cancelled: true };
        await writeFile(result.filePath, html, 'utf8');
        return exported(result.filePath);
      } catch (err) {
        return { error: await showExportError(win, result.filePath, err) };
      }
    } finally {
      progress.end();
    }
  });

  handleIpc(
    'export:pdf',
    async (evt, payload: { title: string; html?: string; options?: unknown; documentTitle?: unknown }) => {
      const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
      if (!win) return null;
      const progress = startExportProgress(win, evt.sender);
      try {
        progress.step('save');
        const result = await dialog.showSaveDialog(win, {
          defaultPath: defaultExportPath(win, payload.title, 'pdf'),
          filters: [{ name: t('filter.pdf'), extensions: ['pdf'] }]
        });
        if (result.canceled || !result.filePath) return null;
        try {
          progress.step('print');
          let pdfBuffer: Buffer;
          if (typeof payload.html === 'string') {
            const options = normalizeExportOptions({ pdf: payload.options }).pdf;
            // The page footer shows the document's own title when the renderer sends one.
            const docTitle =
              typeof payload.documentTitle === 'string' ? payload.documentTitle.trim().slice(0, 200) : '';
            pdfBuffer = await renderPdf(payload.html, options, docTitle || payload.title.replace(/\.[^.]+$/, ''));
          } else {
            // Older callers: print the app window itself
            pdfBuffer = await win.webContents.printToPDF({
              printBackground: true,
              pageSize: state.cachedSettings.pdfPageSize,
              generateDocumentOutline: true
            });
          }
          if (progress.cancelled) return { cancelled: true };
          progress.step('write');
          await writeFile(result.filePath, pdfBuffer);
          return exported(result.filePath);
        } catch (err) {
          return { error: await showExportError(win, result.filePath, err) };
        }
      } finally {
        progress.end();
      }
    }
  );

  handleIpc('export:docx', async (evt, payload: { title: string; doc: ExportDoc; options?: unknown }) => {
    const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
    if (!win) return null;
    if (!payload?.doc || !Array.isArray(payload.doc.blocks)) return { error: 'invalid document' };
    const progress = startExportProgress(win, evt.sender);
    try {
      progress.step('save');
      const result = await dialog.showSaveDialog(win, {
        defaultPath: defaultExportPath(win, payload.title, 'docx'),
        filters: [{ name: t('exportFormat.docx'), extensions: ['docx'] }]
      });
      if (result.canceled || !result.filePath) return null;
      try {
        const options = normalizeExportOptions({ docx: payload.options }).docx;
        const base = createDocxAssets(state.windowActivePaths.get(win.id) ?? null);
        const total = countDocxAssets(payload.doc);
        let done = 0;
        const tick = () => {
          done++;
          progress.step('images', Math.min(done, total), total);
        };
        // Once cancelled, the remaining pictures are skipped (the builder leaves placeholders).
        const assets: DocxAssets = {
          image: async (src) => (progress.cancelled ? null : base.image(src).finally(tick)),
          rasterize: async (svg, w, h) => (progress.cancelled ? null : base.rasterize(svg, w, h).finally(tick))
        };
        progress.step(total ? 'images' : 'build', 0, total);
        const buffer = await buildDocx(payload.doc, options, assets);
        if (progress.cancelled) return { cancelled: true };
        progress.step('write');
        await writeFile(result.filePath, buffer);
        return exported(result.filePath);
      } catch (err) {
        return { error: await showExportError(win, result.filePath, err) };
      }
    } finally {
      progress.end();
    }
  });

  handleIpc('export:cancel', async (evt) => cancelExport(evt.sender.id));

  /** Opens a file this session exported with its default app. */
  handleIpc('export:open', async (_evt, filePath: string) => {
    if (typeof filePath !== 'string' || !exportedFiles.has(filePath)) return false;
    return (await shell.openPath(filePath)) === '';
  });

  handleIpc('pandoc:check', async () => {
    try {
      const { stdout } = await execFileAsync(getPandocCommand(), ['--version']);
      const firstLine = stdout.split(/\r?\n/)[0] ?? 'pandoc';
      return { available: true, version: firstLine.trim() };
    } catch {
      return { available: false };
    }
  });

  handleIpc('export:pandoc', async (evt, payload: { title: string; markdown: string; format: PandocExportFormat }) => {
    const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
    if (!win) return null;
    const spec = PANDOC_FORMATS[payload.format];
    if (!spec) return { error: t('pandoc.unsupportedFormat', { format: String(payload.format) }) };
    const formatLabel = t(`exportFormat.${payload.format}` as const);

    const progress = startExportProgress(win, evt.sender);
    progress.step('save');
    const saveRes = await dialog.showSaveDialog(win, {
      defaultPath: defaultExportPath(win, payload.title, spec.ext),
      filters: [{ name: formatLabel, extensions: [spec.ext] }]
    });
    if (saveRes.canceled || !saveRes.filePath) {
      progress.end();
      return null;
    }
    progress.step('pandoc');

    const activeFile = state.windowActivePaths.get(win.id) ?? null;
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
      if (progress.cancelled) {
        await unlink(saveRes.filePath).catch(() => {});
        return { cancelled: true };
      }
      return exported(saveRes.filePath);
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
      progress.end();
      await unlink(tempMd).catch(() => {});
    }
  });

  handleIpc('import:pandoc', async (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
    return importDocumentWithPandoc(win);
  });
}
