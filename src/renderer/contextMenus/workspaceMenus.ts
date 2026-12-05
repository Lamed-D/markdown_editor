/**
 * @fileoverview Context-menu definitions for the workspace chrome: sidebar file list / tree
 * (file, folder, blank area), outline panel and document tabs. Pure functions for testability.
 */

import { t } from '../../shared/i18n';
import type { FileViewMode } from '../../shared/fileView';
import { item, sep, type MenuEntry } from '../ui/menu';

export type SidebarTarget = { kind: 'file'; path: string } | { kind: 'dir'; path: string } | { kind: 'blank' };

export interface SidebarMenuActions {
  open: (path: string) => void;
  openInNewWindow: (path: string) => void;
  newFile: (dir: string) => void;
  newFolder: (dir: string) => void;
  rename: (path: string) => void;
  duplicate: (path: string) => void;
  trash: (path: string) => void;
  properties: (path: string) => void;
  copyPath: (path: string) => void;
  reveal: (path: string) => void;
  search: () => void;
  refresh: () => void;
  openFolder: () => void;
  setViewMode: (mode: FileViewMode) => void;
}

export interface SidebarMenuContext {
  target: SidebarTarget;
  folderRoot: string | null;
  viewMode: FileViewMode;
  actions: SidebarMenuActions;
}

function viewModeItems(ctx: SidebarMenuContext): MenuEntry[] {
  return [
    item(t('ctx.sidebar.viewList'), () => ctx.actions.setViewMode('list'), { checked: ctx.viewMode === 'list' }),
    item(t('ctx.sidebar.viewTree'), () => ctx.actions.setViewMode('tree'), { checked: ctx.viewMode === 'tree' })
  ];
}

/** Builds the sidebar file panel context menu for a file, folder or blank area. */
export function buildSidebarMenu(ctx: SidebarMenuContext): MenuEntry[] {
  const { target, actions, folderRoot } = ctx;
  if (target.kind === 'file') {
    const p = target.path;
    return [
      item(t('ctx.sidebar.open'), () => actions.open(p)),
      item(t('ctx.sidebar.openInNewWindow'), () => actions.openInNewWindow(p)),
      sep(),
      item(t('ctx.sidebar.rename'), () => actions.rename(p)),
      item(t('ctx.sidebar.duplicate'), () => actions.duplicate(p)),
      item(t('ctx.sidebar.delete'), () => actions.trash(p), { danger: true }),
      sep(),
      item(t('ctx.sidebar.properties'), () => actions.properties(p)),
      item(t('ctx.sidebar.copyFilePath'), () => actions.copyPath(p)),
      item(t('ctx.sidebar.revealFile'), () => actions.reveal(p)),
      sep(),
      ...viewModeItems(ctx)
    ];
  }
  if (target.kind === 'dir') {
    const p = target.path;
    return [
      item(t('ctx.sidebar.newFile'), () => actions.newFile(p)),
      item(t('ctx.sidebar.newFolder'), () => actions.newFolder(p)),
      sep(),
      item(t('ctx.sidebar.rename'), () => actions.rename(p)),
      item(t('ctx.sidebar.delete'), () => actions.trash(p), { danger: true }),
      sep(),
      item(t('ctx.sidebar.copyFolderPath'), () => actions.copyPath(p)),
      item(t('ctx.sidebar.revealInExplorer'), () => actions.reveal(p)),
      sep(),
      ...viewModeItems(ctx)
    ];
  }
  if (!folderRoot) {
    return [item(t('ctx.sidebar.openFolder'), () => actions.openFolder()), sep(), ...viewModeItems(ctx)];
  }
  return [
    item(t('ctx.sidebar.newFile'), () => actions.newFile(folderRoot)),
    item(t('ctx.sidebar.newFolder'), () => actions.newFolder(folderRoot)),
    sep(),
    item(t('ctx.sidebar.search'), () => actions.search()),
    item(t('ctx.sidebar.refresh'), () => actions.refresh()),
    sep(),
    ...viewModeItems(ctx),
    sep(),
    item(t('ctx.sidebar.copyFolderPath'), () => actions.copyPath(folderRoot)),
    item(t('ctx.sidebar.revealInExplorer'), () => actions.reveal(folderRoot)),
    item(t('ctx.sidebar.openOtherFolder'), () => actions.openFolder())
  ];
}

export interface OutlineMenuContext {
  heading: { pos: number; text: string } | null;
  hasHeadings: boolean;
  readOnly: boolean;
  actions: {
    jump: (pos: number) => void;
    copyText: (text: string) => void;
    copyOutline: () => void;
    insertToc: () => void;
    showFiles: () => void;
    togglePopover: () => void;
  };
}

export function buildOutlineMenu(ctx: OutlineMenuContext): MenuEntry[] {
  const { heading, actions } = ctx;
  return [
    ...(heading
      ? [
          item(t('ctx.outline.jump'), () => actions.jump(heading.pos)),
          item(t('ctx.outline.copyHeading'), () => actions.copyText(heading.text)),
          sep()
        ]
      : []),
    item(t('ctx.outline.copyOutline'), () => actions.copyOutline(), { disabled: !ctx.hasHeadings }),
    item(t('ctx.outline.insertToc'), () => actions.insertToc(), { disabled: ctx.readOnly }),
    sep(),
    item(t('ctx.outline.popover'), () => actions.togglePopover()),
    item(t('ctx.outline.showFiles'), () => actions.showFiles())
  ];
}

export interface TabMenuContext {
  tab: { id: string; filePath: string | null; title: string };
  tabCount: number;
  canReopenClosed: boolean;
  actions: {
    close: (id: string) => void;
    closeOthers: (id: string) => void;
    closeRight: (id: string) => void;
    copyPath: (path: string) => void;
    reveal: (path: string) => void;
    rename: (id: string) => void;
    saveAs: (id: string) => void;
    newTab: () => void;
    reopenClosed: () => void;
  };
}

export function buildTabMenu(ctx: TabMenuContext): MenuEntry[] {
  const { tab, actions } = ctx;
  const p = tab.filePath;
  return [
    item(t('ctx.tab.close'), () => actions.close(tab.id), { shortcut: 'Ctrl+W', disabled: ctx.tabCount <= 1 }),
    item(t('ctx.tab.closeOthers'), () => actions.closeOthers(tab.id), { disabled: ctx.tabCount <= 1 }),
    item(t('ctx.tab.closeRight'), () => actions.closeRight(tab.id), { disabled: ctx.tabCount <= 1 }),
    sep(),
    ...(p
      ? [
          item(t('ctx.sidebar.copyFilePath'), () => actions.copyPath(p)),
          item(t('ctx.sidebar.revealFile'), () => actions.reveal(p)),
          item(t('ctx.sidebar.rename'), () => actions.rename(tab.id)),
          sep()
        ]
      : []),
    item(t('ctx.tab.saveAs'), () => actions.saveAs(tab.id), { shortcut: 'Ctrl+Shift+S' }),
    sep(),
    item(t('ctx.tab.newTab'), () => actions.newTab(), { shortcut: 'Ctrl+T' }),
    item(t('ctx.tab.reopenClosed'), () => actions.reopenClosed(), {
      shortcut: 'Ctrl+Shift+T',
      disabled: !ctx.canReopenClosed
    })
  ];
}
