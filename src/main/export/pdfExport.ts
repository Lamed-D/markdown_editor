/**
 * @fileoverview PDF export: prints the standalone export HTML in a hidden window, so the PDF does
 * not depend on the app window (theme, panels, zoom) and gets its own paper size, orientation,
 * margins, scale and header/footer.
 */
import { BrowserWindow } from 'electron';
import { unlink, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { pageMarginsMm, pageSizeMm, type DocStyleMode, type PdfExportOptions } from '../../shared/exportModel';

const MM_PER_INCH = 25.4;

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Header and footer templates for Chromium's print (`pageNumber` / `totalPages` are filled in).
 * The study document style puts the title at the left of the footer and the page at the right.
 */
export function headerFooterTemplates(
  mode: PdfExportOptions['headerFooter'],
  title: string,
  docStyle: DocStyleMode = 'default'
): { headerTemplate: string; footerTemplate: string } | null {
  if (mode === 'none') return null;
  const box = 'font-size:8px;color:#808080;width:100%;padding:0 12mm;font-family:sans-serif;';
  const pages = '<span class="pageNumber"></span> / <span class="totalPages"></span>';
  if (docStyle === 'study') {
    // The title is already in the footer: no header line.
    return {
      headerTemplate: '<span></span>',
      footerTemplate:
        `<div style="${box}display:flex;justify-content:space-between;">` +
        `<span>${escapeHtml(title)}</span><span>${pages}</span></div>`
    };
  }
  return {
    headerTemplate:
      mode === 'titleAndPage' ? `<div style="${box}text-align:left;">${escapeHtml(title)}</div>` : '<span></span>',
    footerTemplate: `<div style="${box}text-align:center;">${pages}</div>`
  };
}

/** Electron `printToPDF` options for the export settings (sizes in inches, orientation applied). */
export function printOptions(options: PdfExportOptions, title: string): Electron.PrintToPDFOptions {
  const size = pageSizeMm(options.page);
  const margins = pageMarginsMm(options.page);
  const templates = headerFooterTemplates(options.headerFooter, title, options.docStyle);
  // Header / footer are drawn inside the margin: keep at least 10 mm for them.
  const minEdge = templates ? 10 : 0;
  const inch = (mm: number) => Math.round((mm / MM_PER_INCH) * 1000) / 1000;
  return {
    pageSize: { width: inch(size.width), height: inch(size.height) },
    landscape: false,
    margins: {
      top: inch(Math.max(margins.top, minEdge)),
      bottom: inch(Math.max(margins.bottom, minEdge)),
      left: inch(margins.left),
      right: inch(margins.right)
    },
    scale: Math.min(2, Math.max(0.5, options.scale / 100)),
    printBackground: options.printBackground,
    preferCSSPageSize: false,
    generateDocumentOutline: true,
    generateTaggedPDF: true,
    displayHeaderFooter: Boolean(templates),
    ...(templates ?? {})
  };
}

/** Renders `html` in a hidden window and prints it to a PDF buffer. */
export async function renderPdf(html: string, options: PdfExportOptions, title: string): Promise<Buffer> {
  const tempFile = join(tmpdir(), `md-export-${process.pid}-${Date.now()}.html`);
  await writeFile(tempFile, html, 'utf8');
  const win = new BrowserWindow({
    show: false,
    width: 1000,
    height: 1400,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true }
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    await win.loadFile(tempFile);
    // Web fonts and images finish loading before the page is printed.
    await Promise.race([
      win.webContents.executeJavaScript(
        `Promise.all([document.fonts.ready, ...Array.from(document.images).map((i) => i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; }))]).then(() => true)`,
        true
      ),
      new Promise((resolve) => setTimeout(resolve, 5000))
    ]).catch(() => undefined);
    return await win.webContents.printToPDF(printOptions(options, title));
  } finally {
    win.destroy();
    await unlink(tempFile).catch(() => {});
  }
}
