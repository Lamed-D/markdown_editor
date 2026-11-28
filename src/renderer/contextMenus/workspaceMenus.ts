/**
 * @fileoverview Context-menu definitions for the workspace chrome: sidebar file list / tree
 * (file, folder, blank area), outline panel and document tabs. Pure functions for testability.
 */

import type { FileViewMode } from '../../shared/fileView';
import { item, sep, type MenuEntry } from '../ui/menu';

export type SidebarTarget =
  | { kind: 'file'; path: string }
  | { kind: 'dir'; path: string }
  | { kind: 'blank' };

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
    item('문서 목록으로 보기 (리스트뷰)', () => ctx.actions.setViewMode('list'), { checked: ctx.viewMode === 'list' }),
    item('파일 이름으로 보기 (트리뷰)', () => ctx.actions.setViewMode('tree'), { checked: ctx.viewMode === 'tree' })
  ];
}

/** Builds the sidebar file panel context menu for a file, folder or blank area. */
export function buildSidebarMenu(ctx: SidebarMenuContext): MenuEntry[] {
  const { target, actions, folderRoot } = ctx;
  if (target.kind === 'file') {
    const p = target.path;
    return [
      item('열기', () => actions.open(p)),
      item('새 창에서 열기', () => actions.openInNewWindow(p)),
      sep(),
      item('이름 바꾸기...', () => actions.rename(p)),
      item('복제', () => actions.duplicate(p)),
      item('삭제', () => actions.trash(p), { danger: true }),
      sep(),
      item('속성', () => actions.properties(p)),
      item('파일 경로 복사', () => actions.copyPath(p)),
      item('파일 위치 열기', () => actions.reveal(p)),
      sep(),
      ...viewModeItems(ctx)
    ];
  }
  if (target.kind === 'dir') {
    const p = target.path;
    return [
      item('새 파일...', () => actions.newFile(p)),
      item('새 폴더...', () => actions.newFolder(p)),
      sep(),
      item('이름 바꾸기...', () => actions.rename(p)),
      item('삭제', () => actions.trash(p), { danger: true }),
      sep(),
      item('폴더 경로 복사', () => actions.copyPath(p)),
      item('탐색기에서 열기', () => actions.reveal(p)),
      sep(),
      ...viewModeItems(ctx)
    ];
  }
  if (!folderRoot) {
    return [item('폴더 열기...', () => actions.openFolder()), sep(), ...viewModeItems(ctx)];
  }
  return [
    item('새 파일...', () => actions.newFile(folderRoot)),
    item('새 폴더...', () => actions.newFolder(folderRoot)),
    sep(),
    item('검색', () => actions.search()),
    item('폴더 새로고침', () => actions.refresh()),
    sep(),
    ...viewModeItems(ctx),
    sep(),
    item('폴더 경로 복사', () => actions.copyPath(folderRoot)),
    item('탐색기에서 열기', () => actions.reveal(folderRoot)),
    item('다른 폴더 열기...', () => actions.openFolder())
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
      ? [item('이 제목으로 이동', () => actions.jump(heading.pos)), item('제목 텍스트 복사', () => actions.copyText(heading.text)), sep()]
      : []),
    item('개요를 마크다운 목록으로 복사', () => actions.copyOutline(), { disabled: !ctx.hasHeadings }),
    item('문서에 목차 삽입', () => actions.insertToc(), { disabled: ctx.readOnly }),
    sep(),
    item('개요 팝오버로 보기', () => actions.togglePopover()),
    item('파일 목록으로 전환', () => actions.showFiles())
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
    item('탭 닫기', () => actions.close(tab.id), { shortcut: 'Ctrl+W', disabled: ctx.tabCount <= 1 }),
    item('다른 탭 모두 닫기', () => actions.closeOthers(tab.id), { disabled: ctx.tabCount <= 1 }),
    item('오른쪽 탭 모두 닫기', () => actions.closeRight(tab.id), { disabled: ctx.tabCount <= 1 }),
    sep(),
    ...(p
      ? [
          item('파일 경로 복사', () => actions.copyPath(p)),
          item('파일 위치 열기', () => actions.reveal(p)),
          item('이름 바꾸기...', () => actions.rename(tab.id)),
          sep()
        ]
      : []),
    item('다른 이름으로 저장...', () => actions.saveAs(tab.id), { shortcut: 'Ctrl+Shift+S' }),
    sep(),
    item('새 탭', () => actions.newTab(), { shortcut: 'Ctrl+T' }),
    item('닫은 탭 다시 열기', () => actions.reopenClosed(), { shortcut: 'Ctrl+Shift+T', disabled: !ctx.canReopenClosed })
  ];
}
