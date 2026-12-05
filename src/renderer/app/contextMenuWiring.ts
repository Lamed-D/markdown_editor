/**
 * @fileoverview Connects the HTML context menus and tooltips to the application.
 */
import { t } from '../../shared/i18n';
import { installContextMenus } from '../contextMenus';
import { installTooltips } from '../ui/tooltip';
import { baseNameOf, notify, copyText } from './util';
import type { AppContext } from './context';

const samePath = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isUnder = (p: string, dir: string) =>
  p.toLowerCase().startsWith(`${dir.toLowerCase()}\\`) || p.toLowerCase().startsWith(`${dir.toLowerCase()}/`);

/** Points open tabs at the new location of a renamed or moved file or folder. */
export function retargetTabPaths(ctx: AppContext, oldPath: string, newPath: string): void {
  for (const t of ctx.tabs) {
    if (!t.filePath) continue;
    if (samePath(t.filePath, oldPath)) {
      t.filePath = newPath;
      t.title = baseNameOf(newPath);
    } else if (isUnder(t.filePath, oldPath)) {
      t.filePath = newPath + t.filePath.slice(oldPath.length);
    }
  }
  ctx.tabsApi.syncWindowContext(ctx.tabsApi.getActiveTab());
  ctx.tabsApi.renderTabs();
}

export function installAppContextMenus(ctx: AppContext): void {
  const { tabs, closedTabs } = ctx;
  // ---- HTML context menus (replaces the native menu and its "Inspect Element") & tooltips ----
  installTooltips();
  installContextMenus({
    editor: ctx.editor,
    isSourceMode: () => ctx.isSourceMode,
    exitSourceMode: () => {
      if (ctx.isSourceMode) ctx.source.toggleSourceMode();
    },
    isReadOnly: () => ctx.readOnlyMode,
    sourceHasSelection: () => Boolean(ctx.sourceCm && !ctx.sourceCm.state.selection.main.empty),
    dispatchFormat: ctx.actions.dispatchFormat,
    dispatchAction: ctx.actions.dispatchAction,
    copyText: async (text) => {
      await copyText(text);
    },
    notify,
    insertImage: () => void ctx.toolbar.insertImageViaDialog(),
    getFolderRoot: () => ctx.currentFolderRoot,
    getViewMode: () => ctx.fileViewMode,
    setViewMode: (mode) => ctx.sidebar.setFileViewMode(mode),
    openFile: (path) => void ctx.sidebar.openFolderItem(path),
    newFileIn: ctx.sidebar.createFileIn,
    refreshFolder: ctx.sidebar.refreshFolderTree,
    openFolder: () => void ctx.sidebar.triggerOpenFolder(),
    showSidebarSearch: () => ctx.actions.dispatchView('sidebar:search'),
    showSidebarFiles: () => ctx.actions.dispatchView('sidebar:files'),
    onPathRenamed: (oldPath, newPath) => retargetTabPaths(ctx, oldPath, newPath),
    onPathTrashed: (path) => {
      let affected = false;
      for (const t of tabs) {
        if (t.filePath && (samePath(t.filePath, path) || isUnder(t.filePath, path))) {
          // Keep the content so it can be saved again elsewhere
          t.filePath = null;
          t.dirty = true;
          t.cleanMarkdown = null;
          affected = true;
        }
      }
      if (affected) {
        ctx.tabsApi.syncWindowContext(ctx.tabsApi.getActiveTab());
        ctx.tabsApi.renderTabs();
      }
    },
    getTabs: () => tabs.map((t) => ({ id: t.id, filePath: t.filePath, title: t.title })),
    switchToTab: ctx.tabsApi.switchToTab,
    closeTab: ctx.tabsApi.closeTab,
    saveTabAs: (id) => {
      const t = tabs.find((x) => x.id === id);
      if (!t) return;
      if (t.id !== ctx.activeTabId) ctx.tabsApi.switchToTab(t.id);
      void ctx.tabsApi.saveTab(ctx.tabsApi.getActiveTab(), true);
    },
    newTab: () => ctx.tabsApi.openInTab({ title: t('doc.untitled'), filePath: null, content: '' }),
    canReopenClosed: () => closedTabs.length > 0,
    getHeadings: () => ctx.editor.getHeadings(),
    jumpToHeading: (pos) => {
      if (ctx.isSourceMode) ctx.source.toggleSourceMode();
      ctx.editor.scrollToPos(pos);
    },
    toggleOutlinePopover: () => ctx.outline.toggleOutlinePopover(),
    getViewState: ctx.view.getViewState,
    toggleCleanView: () => ctx.view.toggleCleanView(),
    setChromePart: (part, visible) => void ctx.view.setChromePart(part, visible)
  });
}
