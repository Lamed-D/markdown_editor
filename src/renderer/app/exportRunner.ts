/**
 * @fileoverview Runs File → Export: asks for the options of HTML / PDF / Word in the export dialog,
 * builds the format (standalone HTML, print HTML for the PDF, export model for Word) and hands it
 * to the main process. The options and the format are saved, so "Export with Previous Settings"
 * repeats the last export without asking, also after a restart.
 */
import { languages } from '@codemirror/language-data';
import type { PandocExportFormat } from '../../preload/index';
import type { ExportOptions } from '../../shared/exportModel';
import { EXPORT_KINDS, type ExportKind } from '../../shared/settings';
import { t } from '../../shared/i18n';
import { resolveCodeLanguage } from '../editor/codeLanguage';
import { areDiagramsRendered, getCodeLineNumberMode } from '../editor/nodeviews/codeBlockView';
import type { AppContext } from './context';
import { showExportDialog, type DialogFormat } from './exportDialog';
import { buildStandaloneHtml } from './exportHtml';
import { browserGraphics, buildExportDoc } from './exportModel';
import { notify } from './util';

const DIALOG_FORMATS: readonly string[] = ['html', 'pdf', 'docx'];

export function isExportKind(kind: string): kind is ExportKind {
  return (EXPORT_KINDS as readonly string[]).includes(kind);
}

export interface ExportRunner {
  /** Menu item: shows the options dialog for HTML / PDF / Word, then exports. */
  exportFromMenu(kind: string): Promise<void>;
  /** Repeats the last export with its saved options. */
  exportPrevious(): Promise<void>;
}

export function createExportRunner(ctx: AppContext): ExportRunner {
  const { writeEl } = ctx.els;

  const remember = async (kind: ExportKind, options: ExportOptions) => {
    ctx.currentSettings = { ...ctx.currentSettings, exportOptions: options, lastExport: kind };
    const saved = await window.editorAPI?.saveSettings({ exportOptions: options, lastExport: kind });
    if (saved) ctx.currentSettings = saved;
  };

  const run = async (kind: ExportKind, options: ExportOptions) => {
    const api = window.editorAPI;
    if (!api) return;
    ctx.source.ensureRenderedView();
    const tab = ctx.tabsApi.getActiveTab();
    const markdown = ctx.tabsApi.getCurrentMarkdown();
    const body = document.body;
    const previousCursor = body.style.cursor;
    body.style.cursor = 'progress';
    try {
      if (kind === 'html') {
        const html = await buildStandaloneHtml(writeEl, tab.title, { html: options.html, markdown });
        await api.exportHtml(tab.title, html);
      } else if (kind === 'pdf') {
        const html = await buildStandaloneHtml(writeEl, tab.title, { pdf: options.pdf, markdown });
        await api.exportPdf(tab.title, html, options.pdf);
      } else if (kind === 'docx' && options.docx.engine === 'builtin') {
        const doc = await buildExportDoc(markdown, tab.title, {
          ...browserGraphics,
          lineNumberMode: getCodeLineNumberMode(),
          diagrams: areDiagramsRendered(),
          isKnownLanguage: (lang) => Boolean(resolveCodeLanguage(languages, lang))
        });
        await api.exportDocx(tab.title, doc, options.docx);
      } else {
        await api.exportPandoc(tab.title, markdown, kind as PandocExportFormat);
      }
    } catch (err) {
      notify(t('export.failedTitle'), err instanceof Error ? err.message : String(err));
    } finally {
      body.style.cursor = previousCursor;
    }
  };

  return {
    async exportFromMenu(kind) {
      if (!isExportKind(kind)) return;
      let options = ctx.currentSettings.exportOptions;
      if (DIALOG_FORMATS.includes(kind)) {
        ctx.source.ensureRenderedView();
        const chosen = await showExportDialog(kind as DialogFormat, options);
        if (!chosen) return;
        options = chosen;
      }
      await remember(kind, options);
      await run(kind, options);
    },
    async exportPrevious() {
      const kind = ctx.currentSettings.lastExport;
      if (!kind) {
        notify(t('notify.exportPrevious'), t('notify.noPreviousExport'));
        return;
      }
      await run(kind, ctx.currentSettings.exportOptions);
    }
  };
}
