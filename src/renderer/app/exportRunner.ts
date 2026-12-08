/**
 * @fileoverview Runs File → Export: asks for the options of HTML / PDF / Word in the export dialog,
 * builds the format (standalone HTML, print HTML for the PDF, export model for Word) and hands it
 * to the main process. The options and the format are saved, so "Export with Previous Settings"
 * repeats the last export without asking, also after a restart. While it runs, the export toast
 * shows each step (preparing, waiting for the save dialog, pictures n / total, writing) with Cancel.
 */
import { languages } from '@codemirror/language-data';
import type { ExportProgressInfo, ExportResult, PandocExportFormat } from '../../preload/index';
import type { ExportOptions } from '../../shared/exportModel';
import { frontMatterTitle, resolveDocStyle } from '../../shared/docStyle';
import { EXPORT_KINDS, type ExportKind } from '../../shared/settings';
import { t } from '../../shared/i18n';
import { resolveCodeLanguage } from '../editor/codeLanguage';
import { areDiagramsRendered, getCodeLineNumberMode } from '../editor/nodeviews/codeBlockView';
import type { AppContext } from './context';
import { showExportDialog, type DialogFormat } from './exportDialog';
import { buildStandaloneHtml } from './exportHtml';
import { browserGraphics, buildExportDoc } from './exportModel';
import {
  hideExportProgress,
  isExportCancelling,
  showExportDone,
  showExportNote,
  showExportProgress
} from './exportProgress';
import { notify } from './util';

class ExportCancelled extends Error {}

/** Toast text for a step the main process reports. */
function phaseText(info: ExportProgressInfo, kind: ExportKind): string {
  switch (info.phase) {
    case 'save':
      return t('exportProgress.save');
    case 'images':
      return info.total
        ? t('exportProgress.images', { done: info.done ?? 0, total: info.total })
        : t('exportProgress.build');
    case 'build':
      return t('exportProgress.build');
    case 'print':
      return t('exportProgress.print');
    case 'pandoc':
      return t('exportProgress.pandoc', { format: t(`exportFormat.${kind as PandocExportFormat}` as const) });
    default:
      return t('exportProgress.write');
  }
}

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

  let busy: ExportKind | null = null;
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    void window.editorAPI?.cancelExport();
  };
  const progress = (text: string, ratio: number | null, cancellable = true) =>
    showExportProgress(text, ratio, cancel, cancellable);

  window.editorAPI?.onExportProgress((info) => {
    if (!busy || isExportCancelling()) return;
    const ratio = info.phase === 'images' && info.total ? (info.done ?? 0) / info.total : null;
    progress(phaseText(info, busy), ratio, info.phase !== 'save');
  });

  const run = async (kind: ExportKind, options: ExportOptions) => {
    const api = window.editorAPI;
    if (!api) return;
    if (busy) {
      notify(t('exportProgress.title'), t('exportProgress.busy'));
      return;
    }
    busy = kind;
    cancelled = false;
    ctx.source.ensureRenderedView();
    const tab = ctx.tabsApi.getActiveTab();
    const markdown = ctx.tabsApi.getCurrentMarkdown();
    // The export dialog's choice, else the document's front matter, else the app setting.
    const formatOptions = kind === 'html' || kind === 'pdf' || kind === 'docx' ? options[kind] : null;
    const docStyle = resolveDocStyle(markdown, ctx.currentSettings.documentStyle, formatOptions?.docStyle);
    const styleOptions = { docStyle, studyHandwriting: ctx.currentSettings.studyHandwriting };
    progress(t('exportProgress.prepare'), null);
    // math and diagrams are drawn here, one by one: count them and stop between them when cancelled
    let drawn = 0;
    const counted =
      <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
      async (...args: A): Promise<R> => {
        if (cancelled) throw new ExportCancelled();
        const out = await fn(...args);
        drawn++;
        if (!cancelled) progress(t('exportProgress.graphics', { done: drawn }), null);
        return out;
      };
    let res: ExportResult | null = null;
    try {
      if (kind === 'html') {
        const html = await buildStandaloneHtml(writeEl, tab.title, { html: options.html, markdown, ...styleOptions });
        if (cancelled) throw new ExportCancelled();
        res = await api.exportHtml(tab.title, html);
      } else if (kind === 'pdf') {
        const html = await buildStandaloneHtml(writeEl, tab.title, { pdf: options.pdf, markdown, ...styleOptions });
        if (cancelled) throw new ExportCancelled();
        // The main process lays out the page footer for the resolved style.
        const docTitle = docStyle === 'study' ? (frontMatterTitle(markdown) ?? undefined) : undefined;
        res = await api.exportPdf(tab.title, html, { ...options.pdf, docStyle }, docTitle);
      } else if (kind === 'docx' && options.docx.engine === 'builtin') {
        const doc = await buildExportDoc(markdown, tab.title, {
          renderMath: counted(browserGraphics.renderMath),
          renderDiagram: counted(browserGraphics.renderDiagram),
          lineNumberMode: getCodeLineNumberMode(),
          diagrams: areDiagramsRendered(),
          isKnownLanguage: (lang) => Boolean(resolveCodeLanguage(languages, lang))
        });
        if (docStyle !== 'default') doc.meta.docStyle = docStyle;
        if (cancelled) throw new ExportCancelled();
        res = await api.exportDocx(tab.title, doc, options.docx);
      } else {
        res = await api.exportPandoc(tab.title, markdown, kind as PandocExportFormat);
      }
    } catch (err) {
      if (err instanceof ExportCancelled) res = { cancelled: true };
      else notify(t('export.failedTitle'), err instanceof Error ? err.message : String(err));
    } finally {
      busy = null;
      hideExportProgress();
    }
    // null = the save dialog was closed; errors were already shown by the main process
    if (res?.cancelled) showExportNote(t('exportProgress.cancelled'));
    else if (res?.filePath) showExportDone(res.filePath);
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
