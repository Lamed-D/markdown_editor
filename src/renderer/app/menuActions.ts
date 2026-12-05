/**
 * @fileoverview Menu actions sent by the main process: the Electron menu bindings and the large
 * `dispatchAction` switch (File / Edit / Paragraph / Format / View / Themes).
 */
import { redo as cmRedo, undo as cmUndo } from '@codemirror/commands';
import { EditorView as CMView } from '@codemirror/view';
import type { PandocExportFormat } from '../../preload/index';
import { getLocale, t } from '../../shared/i18n';
import { normalizeThemeId, type LineEnding } from '../../shared/settings';
import type { EditorAction } from '../editor/createEditor';
import { showPromptDialog } from '../promptDialog';
import { showHistoryDialog } from '../historyDialog';
import { texToMathML } from '../editor/math/mathjaxEngine';
import { autoIndentActiveCodeBlock } from '../editor/nodeviews/codeBlockView';
import { getLastActiveMath } from '../editor/nodeviews/mathView';
import { stepSearchMatch } from '../editor/plugins/searchPlugin';
import { formatReadingTime, baseNameOf, notify, copyText, writeRichClipboard } from './util';
import { cleanExportFragment, stripPresentation, buildWordHtml, buildExportHtml } from './exportHtml';
import type { AppContext, MenuActionsApi } from './context';

export function createMenuActions(ctx: AppContext): MenuActionsApi {
  const { tabs, closedTabs } = ctx;
  const { writeEl, sidebarSearchInput, searchPanelEl, wordCountPopover } = ctx.els;
  let lastExportKind: string | null = null;

  const dispatchFormat = (command: string) => {
    if (ctx.isSourceMode) ctx.source.toggleSourceMode();
    ctx.editor.applyFormatCommand(command);
  };

  const dispatchView = (action: string) => {
    if (action === 'toggleCleanView') {
      ctx.view.toggleCleanView();
    } else if (action === 'toggleSidebar') {
      ctx.sidebar.applySidebarVisibility(!ctx.sidebarVisible);
    } else if (action === 'sidebar:files') {
      ctx.sidebar.applySidebarVisibility(true);
      ctx.sidebar.setSidebarTab('files');
    } else if (action === 'sidebar:files:list') {
      ctx.sidebar.applySidebarVisibility(true);
      ctx.sidebar.setSidebarTab('files');
      ctx.sidebar.setFileViewMode('list');
    } else if (action === 'sidebar:files:tree') {
      ctx.sidebar.applySidebarVisibility(true);
      ctx.sidebar.setSidebarTab('files');
      ctx.sidebar.setFileViewMode('tree');
    } else if (action === 'sidebar:outline') {
      ctx.sidebar.applySidebarVisibility(true);
      ctx.sidebar.setSidebarTab('outline');
    } else if (action === 'sidebar:search') {
      ctx.sidebar.applySidebarVisibility(true);
      ctx.sidebar.setSidebarTab('search');
      sidebarSearchInput?.focus();
    } else if (action === 'toggleFocus') {
      ctx.focusMode = !ctx.focusMode;
      ctx.editor.setFocusMode(ctx.focusMode);
      ctx.view.syncModeBadges();
    } else if (action === 'toggleTypewriter') {
      ctx.typewriterMode = !ctx.typewriterMode;
      ctx.editor.setTypewriterMode(ctx.typewriterMode);
      ctx.view.syncModeBadges();
    } else if (action === 'toggleReadOnly') {
      ctx.readOnlyMode = !ctx.readOnlyMode;
      ctx.editor.setReadOnly(ctx.readOnlyMode);
      ctx.view.syncModeBadges();
    }
  };

  // ---------------------------------------------------------------------------
  // Extended menu actions (File / Edit / Paragraph / Format / View / Themes)
  // ---------------------------------------------------------------------------

  const runEditorAction = (action: EditorAction, arg?: unknown): string | null => {
    ctx.source.ensureRenderedView();
    return ctx.editor.runAction(action, arg);
  };

  const showProperties = async () => {
    const tab = ctx.tabsApi.getActiveTab();
    const stats = ctx.editor.getStats();
    const lines = [
      t('props.words', { n: stats.words }),
      t('props.chars', { chars: stats.chars, noSpace: stats.charsNoSpace }),
      t('props.lines', { n: stats.lines }),
      t('props.readingTime', { time: formatReadingTime(stats.minutes, stats.seconds) }),
      t('props.lineEnding', { value: tab.lineEnding === 'crlf' ? 'Windows (CRLF)' : 'Unix (LF)' }),
      t('props.encoding', { encoding: (tab.encoding ?? 'utf-8').toUpperCase() })
    ];
    if (tab.filePath) {
      const st = await window.editorAPI?.statFile?.(tab.filePath);
      lines.unshift(t('props.path', { path: tab.filePath }));
      if (st) {
        const locale = getLocale();
        lines.push(t('props.size', { size: st.size.toLocaleString(locale) }));
        lines.push(t('props.created', { date: new Date(st.created).toLocaleString(locale) }));
        lines.push(t('props.modified', { date: new Date(st.modified).toLocaleString(locale) }));
      }
    }
    notify(t('props.title'), tab.title, lines.join('\n'));
  };

  const dispatchAction = async (action: string, arg?: unknown) => {
    const tab = ctx.tabsApi.getActiveTab();
    switch (action) {
      case 'undo':
      case 'redo': {
        // A focused CodeMirror (block source panel, code block, math editor) undoes its own edits.
        const focusedCmEl = document.activeElement?.closest('.cm-editor');
        const focusedCm = focusedCmEl instanceof HTMLElement ? CMView.findFromDOM(focusedCmEl) : null;
        const cmTarget = focusedCm ?? (ctx.isSourceMode ? ctx.sourceCm : null);
        if (cmTarget) {
          (action === 'undo' ? cmUndo : cmRedo)(cmTarget);
        } else {
          ctx.editor.runAction(action);
        }
        break;
      }
      case 'editBlockSource':
      case 'editMarkSource':
        runEditorAction(action, arg);
        break;
      case 'select':
      case 'delete':
      case 'jump':
      case 'task':
      case 'listIndent':
      case 'insertParagraph':
      case 'insertFootnote':
      case 'insertComment':
        runEditorAction(action, arg);
        break;
      case 'copyCodeContent':
      case 'copyTable': {
        const text = runEditorAction(action);
        if (text) await copyText(text);
        else notify(t('notify.copy'), action === 'copyTable' ? t('notify.notInTable') : t('notify.notInCodeBlock'));
        break;
      }
      case 'copyAsMarkdown':
        await copyText(
          ctx.isSourceMode
            ? ctx.source.sourceSelectionText()
            : ctx.editor.getSelectionMarkdown() || ctx.tabsApi.getCurrentMarkdown()
        );
        break;
      case 'copyAsPlain':
        await copyText(
          ctx.isSourceMode ? ctx.source.sourceSelectionText() : ctx.editor.getSelectionText() || writeEl.innerText
        );
        break;
      case 'copyAsHtml': {
        ctx.source.ensureRenderedView();
        const sel = window.getSelection();
        let html: string;
        if (sel && sel.rangeCount > 0 && !sel.isCollapsed && writeEl.contains(sel.anchorNode)) {
          const holder = document.createElement('div');
          holder.appendChild(sel.getRangeAt(0).cloneContents());
          html = cleanExportFragment(holder).innerHTML;
        } else {
          html = cleanExportFragment(writeEl.cloneNode(true) as HTMLElement).innerHTML;
        }
        await copyText(html);
        break;
      }
      case 'pastePlain': {
        const text = window.editorAPI?.readClipboardText
          ? await window.editorAPI.readClipboardText()
          : await navigator.clipboard.readText();
        if (ctx.isSourceMode && ctx.sourceCm) {
          ctx.sourceCm.dispatch(ctx.sourceCm.state.replaceSelection(text));
        } else {
          ctx.editor.insertPlainText(text);
        }
        break;
      }
      case 'findStep':
        ctx.source.ensureRenderedView();
        if (searchPanelEl?.hidden) ctx.find.openFindPanel(false);
        stepSearchMatch(ctx.editor.view, Number(arg) < 0 ? -1 : 1);
        ctx.find.updateSearchCountBadge();
        break;
      case 'reopenClosed': {
        const rec = closedTabs.pop();
        if (!rec) break;
        if (rec.filePath && window.editorAPI?.readFile) {
          const res = await window.editorAPI.readFile(rec.filePath);
          if (!('error' in res)) {
            ctx.tabsApi.openInTab({
              title: baseNameOf(rec.filePath),
              filePath: rec.filePath,
              content: res.content,
              encoding: res.encoding
            });
            break;
          }
        }
        ctx.tabsApi.openInTab({ title: rec.title, filePath: null, content: rec.content, dirty: true });
        break;
      }
      case 'saveAll': {
        const startId = ctx.activeTabId;
        for (const t of [...tabs]) {
          if (!t.dirty || t.isGuide) continue;
          if (!t.filePath && t.id !== ctx.activeTabId) ctx.tabsApi.switchToTab(t.id);
          if (!(await ctx.tabsApi.saveTab(t, false))) break;
        }
        if (tabs.some((t) => t.id === startId)) ctx.tabsApi.switchToTab(startId);
        break;
      }
      case 'versionHistory': {
        const api = window.editorAPI;
        const path = tab.filePath;
        if (!path || !api?.listHistory) {
          notify(t('history.title'), t('history.unsaved'));
          break;
        }
        ctx.source.ensureRenderedView();
        // Versions are stored as saved (maybe CRLF); the editor works with LF
        const toLf = (text: string) => ctx.tabsApi.normalizeIncoming(text).content;
        const restored = await showHistoryDialog({
          list: () => api.listHistory(path),
          read: async (id) => {
            const text = await api.readHistory(path, id);
            return text === null ? null : toLf(text);
          },
          current: () => ctx.tabsApi.getCurrentMarkdown()
        });
        // Not written to disk: the tab becomes modified and the restore can be undone
        if (restored !== null && ctx.activeTabId === tab.id) {
          ctx.editor.replaceMarkdown(restored);
          ctx.outline.renderOutline();
        }
        break;
      }
      case 'reloadFromDisk': {
        if (!tab.filePath) break;
        if (tab.dirty && !window.confirm(t('dialog.reloadDiscard', { title: tab.title }))) break;
        await ctx.tabsApi.reloadTabFromDisk(tab, typeof arg === 'string' ? arg : null);
        break;
      }
      case 'duplicate': {
        const md = ctx.tabsApi.getCurrentMarkdown();
        const stem = tab.title.replace(/\.[^.]+$/, '');
        ctx.tabsApi.openInTab({ title: t('doc.copyName', { stem }), filePath: null, content: md, dirty: true });
        break;
      }
      case 'rename': {
        if (!tab.filePath || !window.editorAPI?.renameFile) break;
        const answer = await showPromptDialog({
          title: t('dialog.rename'),
          fields: [{ name: 'name', label: t('dialog.newFileName'), value: tab.title }],
          okLabel: t('dialog.renameOk'),
          required: 'name'
        });
        const name = answer?.name.trim();
        if (!name || name === tab.title) break;
        const res = await window.editorAPI.renameFile(tab.filePath, name);
        if (res.error || !res.filePath) {
          notify(t('dialog.renameFailed'), res.error ?? t('common.unknownError'));
          break;
        }
        tab.filePath = res.filePath;
        tab.title = baseNameOf(res.filePath);
        ctx.tabsApi.syncWindowContext(tab);
        ctx.tabsApi.renderTabs();
        if (ctx.currentFolderRoot) {
          ctx.currentTree = await window.editorAPI.refreshFolder(ctx.currentFolderRoot);
          ctx.sidebar.renderFileTree();
        }
        break;
      }
      case 'moveTo': {
        if (!tab.filePath || !window.editorAPI?.moveFile) break;
        if (tab.dirty) await ctx.tabsApi.saveTab(tab, false);
        const res = await window.editorAPI.moveFile(tab.filePath);
        if (!res) break;
        if (res.error || !res.filePath) {
          notify(t('dialog.moveFailed'), res.error ?? t('common.unknownError'));
          break;
        }
        tab.filePath = res.filePath;
        tab.title = baseNameOf(res.filePath);
        ctx.tabsApi.syncWindowContext(tab);
        ctx.tabsApi.renderTabs();
        break;
      }
      case 'properties':
        await showProperties();
        break;
      case 'exportPrevious':
        if (lastExportKind) {
          // Re-run through the same path the menu uses
          const kind = lastExportKind;
          ctx.source.ensureRenderedView();
          if (kind === 'html') await window.editorAPI?.exportHtml(tab.title, buildExportHtml(writeEl, tab.title));
          else if (kind === 'pdf') await window.editorAPI?.exportPdf(tab.title);
          else
            await window.editorAPI?.exportPandoc(
              tab.title,
              ctx.tabsApi.getCurrentMarkdown(),
              kind as PandocExportFormat
            );
        } else {
          notify(t('notify.exportPrevious'), t('notify.noPreviousExport'));
        }
        break;
      case 'lineEnding': {
        const next: LineEnding = arg === 'crlf' ? 'crlf' : 'lf';
        if (tab.lineEnding !== next) {
          tab.lineEnding = next;
          // A saved file becomes dirty (switching back clears it again); an untitled one has
          // nothing on disk to differ from.
          if (tab.filePath) ctx.tabsApi.refreshDirty(tab, ctx.tabsApi.getCurrentMarkdown());
          else tab.cleanLineEnding = next;
          ctx.tabsApi.syncWindowContext(tab);
          ctx.tabsApi.renderTabs();
        }
        break;
      }
      case 'copyToWord':
      case 'copyNoTheme': {
        ctx.source.ensureRenderedView();
        const sel = window.getSelection();
        const holder = document.createElement('div');
        if (sel && sel.rangeCount > 0 && !sel.isCollapsed && writeEl.contains(sel.anchorNode)) {
          holder.appendChild(sel.getRangeAt(0).cloneContents());
        } else {
          holder.appendChild(writeEl.cloneNode(true));
        }
        const fragment = cleanExportFragment(holder);
        const html = action === 'copyToWord' ? buildWordHtml(fragment) : stripPresentation(fragment).innerHTML;
        await writeRichClipboard(html, fragment.innerText || fragment.textContent || '');
        break;
      }
      case 'copyMathML':
      case 'copyTeX': {
        const math = getLastActiveMath();
        if (!math || !math.latex.trim()) {
          notify(t('notify.copyMath'), t('notify.clickMathFirst'));
          break;
        }
        if (action === 'copyTeX') {
          await copyText(math.display ? `$$\n${math.latex}\n$$` : `$${math.latex}$`);
        } else {
          const mml = await texToMathML(math.latex, math.display);
          if (mml) await copyText(mml);
          else notify(t('notify.copyMathML'), t('notify.mathMLFailed'));
        }
        break;
      }
      case 'codeIndent':
        if (!autoIndentActiveCodeBlock(arg === 'all')) {
          notify(t('notify.autoIndent'), t('notify.clickCodeFirst'));
        }
        break;
      case 'insertLinkByUrl': {
        ctx.source.ensureRenderedView();
        const selected = ctx.editor.getSelectionText();
        const res = await showPromptDialog({
          title: t('dialog.insertLink'),
          fields: [
            { name: 'href', label: 'URL', placeholder: t('dialog.linkUrlPlaceholder') },
            {
              name: 'text',
              label: t('dialog.linkText'),
              value: selected,
              placeholder: t('dialog.linkTextPlaceholder')
            },
            { name: 'title', label: t('dialog.linkTitle'), placeholder: t('dialog.linkTitlePlaceholder') }
          ],
          okLabel: t('common.insert'),
          required: 'href'
        });
        if (res) ctx.editor.insertLink({ href: res.href, text: res.text || undefined, title: res.title });
        break;
      }
      case 'insertImageByUrl': {
        ctx.source.ensureRenderedView();
        const res = await showPromptDialog({
          title: t('dialog.insertWebImage'),
          fields: [
            { name: 'src', label: t('dialog.imageUrl'), placeholder: 'https://example.com/image.png' },
            { name: 'alt', label: t('dialog.altText'), placeholder: t('dialog.altPlaceholder') }
          ],
          okLabel: t('common.insert'),
          required: 'src'
        });
        if (res)
          await ctx.editor.insertImageFromSource({ src: res.src.trim(), alt: res.alt.trim() || t('doc.imageAlt') });
        break;
      }
      case 'toggleOutlinePopover':
        ctx.outline.toggleOutlinePopover();
        break;
      case 'toggleWordCount':
        if (wordCountPopover) {
          ctx.status.updateStats();
          wordCountPopover.hidden = !wordCountPopover.hidden;
        }
        break;
      case 'switchTab': {
        if (tabs.length < 2) break;
        const idx = tabs.findIndex((t) => t.id === ctx.activeTabId);
        const dir = Number(arg) < 0 ? -1 : 1;
        ctx.tabsApi.switchToTab(tabs[(idx + dir + tabs.length) % tabs.length].id);
        break;
      }
      case 'openText': {
        const payload = arg as { title?: string; content?: string } | undefined;
        if (payload?.content) {
          ctx.tabsApi.openInTab({
            title: payload.title ?? t('doc.generic'),
            filePath: null,
            content: payload.content,
            isGuide: true
          });
        }
        break;
      }
      case 'openSettingsPane':
        await ctx.settingsUi.openSettingsPane(String(arg ?? 'general'));
        break;
      case 'setCustomTheme': {
        const name = String(arg ?? '');
        ctx.currentSettings = { ...ctx.currentSettings, customTheme: name };
        await ctx.view.applyCustomTheme(name);
        if (window.editorAPI?.saveSettings) {
          ctx.currentSettings = await window.editorAPI.saveSettings({ customTheme: name });
        }
        break;
      }
      default:
        break;
    }
  };

  const installMenuBindings = () => {
    // Electron IPC Menu bindings
    window.editorAPI?.onMenuNew(() => {
      void window.editorAPI?.newWindow();
    });
    window.editorAPI?.onMenuNewTab(() => {
      ctx.tabsApi.openInTab({ title: t('doc.untitled'), filePath: null, content: '' });
    });
    window.editorAPI?.onMenuCloseTab(() => ctx.tabsApi.closeTab(ctx.activeTabId));
    window.editorAPI?.onMenuOpened((file) => {
      ctx.tabsApi.openInTab({
        title: baseNameOf(file.filePath),
        filePath: file.filePath,
        content: file.content,
        encoding: file.encoding
      });
    });
    window.editorAPI?.onMenuFolderOpened((folder) => {
      ctx.currentFolderRoot = folder.rootPath;
      ctx.currentTree = folder.tree;
      ctx.sidebar.applySidebarVisibility(true);
      ctx.sidebar.setSidebarTab('files');
      ctx.sidebar.renderFileTree();
    });
    window.editorAPI?.onMenuRequestSave((saveAs) => void ctx.tabsApi.saveActiveTab(saveAs));
    window.editorAPI?.onMenuToggleSource(() => ctx.source.toggleSourceMode());
    window.editorAPI?.onMenuFormat(dispatchFormat);
    window.editorAPI?.onMenuFind((replaceMode) => ctx.find.openFindPanel(replaceMode));
    window.editorAPI?.onMenuInsertImage(() => void ctx.toolbar.insertImageViaDialog());
    window.editorAPI?.onMenuSetTheme((theme) => {
      ctx.view.setTheme(theme);
      void ctx.view.applyCustomTheme('');
      ctx.currentSettings = { ...ctx.currentSettings, customTheme: '' };
      void window.editorAPI?.saveSettings({ theme: normalizeThemeId(theme), customTheme: '' });
    });
    window.editorAPI?.onMenuQuickOpen(() => void ctx.quickOpen.openQuickOpenModal());
    window.editorAPI?.onMenuOpenSettings(() => void ctx.settingsUi.openSettingsModal());
    window.editorAPI?.onMenuSettingsUpdated((nextSettings) => {
      ctx.view.applyAllSettings(nextSettings);
      void ctx.shortcutController.refresh();
    });
    window.editorAPI?.onMenuViewAction(dispatchView);
    window.editorAPI?.onMenuExport(async (kind) => {
      if (ctx.isSourceMode) ctx.source.toggleSourceMode();
      const tab = ctx.tabsApi.getActiveTab();
      lastExportKind = kind;
      if (kind === 'html') {
        await window.editorAPI?.exportHtml(tab.title, buildExportHtml(writeEl, tab.title));
      } else if (kind === 'pdf') {
        await window.editorAPI?.exportPdf(tab.title);
      } else {
        await window.editorAPI?.exportPandoc(tab.title, ctx.tabsApi.getCurrentMarkdown(), kind as PandocExportFormat);
      }
    });
  };

  const installMenuAction = () => {
    window.editorAPI?.onMenuAction?.(dispatchAction);
  };

  return { dispatchFormat, dispatchView, dispatchAction, installMenuBindings, installMenuAction };
}
