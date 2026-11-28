/**
 * @fileoverview Routes right-clicks to the matching HTML context menu. The main process forwards
 * Electron's `context-menu` event (with spelling suggestions) as `context:open`; here we find what
 * was clicked via `elementFromPoint` and open the editor / source / sidebar / outline / tab menu.
 * Clicks on other chrome (toolbar, status bar, blank panes) intentionally show no menu.
 */

import type { ContextMenuPayload } from '../../preload/index';
import type { FileViewMode } from '../../shared/fileView';
import type { MarkdownEditorController } from '../editor/createEditor';
import { findGraphic, toStandaloneSvg } from '../editor/graphicExport';
import { setColumnAlign } from '../editor/nodeviews/tableToolbar';
import { showPromptDialog } from '../promptDialog';
import { openMenu, type MenuEntry } from '../ui/menu';
import { buildEditorMenu, buildSourceMenu } from './editorMenu';
import { buildOutlineMenu, buildSidebarMenu, buildTabMenu, type SidebarTarget } from './workspaceMenus';

export interface ContextMenuHost {
  editor: MarkdownEditorController;
  isSourceMode: () => boolean;
  exitSourceMode: () => void;
  isReadOnly: () => boolean;
  sourceHasSelection: () => boolean;
  dispatchFormat: (cmd: string) => void;
  dispatchAction: (name: string, arg?: unknown) => unknown;
  copyText: (text: string) => Promise<void>;
  notify: (title: string, message: string, detail?: string) => void;
  insertImage: () => void;
  // sidebar
  getFolderRoot: () => string | null;
  getViewMode: () => FileViewMode;
  setViewMode: (mode: FileViewMode) => void;
  openFile: (path: string) => void;
  newFileIn: (dir: string) => Promise<void>;
  refreshFolder: () => Promise<void>;
  openFolder: () => void;
  showSidebarSearch: () => void;
  showSidebarFiles: () => void;
  onPathRenamed: (oldPath: string, newPath: string) => void;
  onPathTrashed: (path: string) => void;
  // tabs
  getTabs: () => { id: string; filePath: string | null; title: string }[];
  switchToTab: (id: string) => void;
  closeTab: (id: string) => void;
  saveTabAs: (id: string) => void;
  newTab: () => void;
  canReopenClosed: () => boolean;
  // outline
  getHeadings: () => { pos: number; text: string; level: number }[];
  jumpToHeading: (pos: number) => void;
  toggleOutlinePopover: () => void;
}

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Electron accelerator → display text ("CmdOrCtrl+Shift+C" → "Ctrl+Shift+C"). */
export function formatAccelerator(acc: string): string {
  return acc.replace(/\b(?:CommandOrControl|CmdOrCtrl|Control)\b/gi, 'Ctrl').replace(/\bPlus\b/g, '+');
}

export function installContextMenus(host: ContextMenuHost): void {
  let shortcutMap = new Map<string, string>();
  const loadShortcuts = async () => {
    const list = (await window.editorAPI?.listShortcuts?.()) ?? [];
    shortcutMap = new Map();
    for (const s of list) {
      if (s.acc && !shortcutMap.has(s.label)) shortcutMap.set(s.label, formatAccelerator(s.acc));
    }
  };
  void loadShortcuts();
  window.editorAPI?.onMenuSettingsUpdated?.(() => void loadShortcuts());
  const shortcut = (label: string) => shortcutMap.get(label);

  const api = () => window.editorAPI;
  const openExternal = (url: string) => window.open(url, '_blank');

  // ---------------------------------------------------------------- editor
  const editorMenu = (payload: ContextMenuPayload, target: Element): MenuEntry[] => {
    const { editor } = host;
    editor.placeCursorAtCoords(payload.x, payload.y);
    const info = editor.getContextInfo(target);
    const graphic = findGraphic(target);
    const setImageSrc = (pos: number, src: string) => editor.setImageAttrs(pos, { src });
    const reportError = (title: string, res: { error?: string } | null | undefined) => {
      if (res?.error) host.notify(title, res.error);
    };
    return buildEditorMenu({
      info,
      payload,
      shortcut,
      graphic: graphic?.kind ?? null,
      actions: {
        uploadImage: async (pos, src) => {
          const res = await api()?.uploadImage({ src });
          if (res?.url) setImageSrc(pos, res.url);
          else reportError('이미지 업로드', res);
        },
        copyImageToFolder: async (pos, src) => {
          const res = await api()?.copyImageToFolder({ src });
          if (res?.src) setImageSrc(pos, res.src);
          else host.notify('이미지 복사', '이미지를 복사하지 못했습니다.');
        },
        moveImage: async (pos, src) => {
          const res = await api()?.moveImage(src);
          if (res?.src) setImageSrc(pos, res.src);
          else reportError('이미지 이동', res);
        },
        saveImageAs: async (src) => reportError('이미지 저장', await api()?.saveImageAs(src)),
        copyGraphic: async () => {
          if (!graphic) return;
          reportError('이미지로 복사', await api()?.copyGraphicAsImage(toStandaloneSvg(graphic.svg)));
        },
        saveGraphic: async () => {
          if (!graphic) return;
          const name = graphic.kind === 'diagram' ? 'diagram.png' : 'math.png';
          reportError('다른 이름으로 저장', await api()?.saveGraphicAs({ ...toStandaloneSvg(graphic.svg), defaultName: name }));
        },
        native: (cmd) => void api()?.nativeEdit(cmd),
        format: host.dispatchFormat,
        action: (name, arg) => void host.dispatchAction(name, arg),
        replaceMisspelling: (w) => void api()?.replaceMisspelling(w),
        addWord: (w) => void api()?.addWordToDictionary(w),
        openLink: (href) => {
          if (href.startsWith('#')) {
            const id = decodeURIComponent(href.slice(1));
            document.getElementById(id)?.scrollIntoView({ block: 'start' });
          } else openExternal(href);
        },
        copyText: (t) => void host.copyText(t),
        copyImage: () => void api()?.copyImageAt(payload.x, payload.y),
        revealImage: (src) => void api()?.revealImage(src),
        setImageZoom: (pos, zoom) => editor.setImageAttrs(pos, zoom ? { zoom, useHtml: true } : { zoom: null }),
        setImageSyntax: (pos, useHtml) => editor.setImageAttrs(pos, useHtml ? { useHtml } : { useHtml, zoom: null, width: null }),
        deleteImage: (pos) => editor.deleteImageAt(pos),
        deleteBlock: (pos) => editor.deleteBlockAt(pos),
        setColumnAlign: (align) => {
          setColumnAlign(align)(editor.view.state, editor.view.dispatch);
          editor.view.focus();
        },
        insertImage: host.insertImage,
        searchWeb: (text) => openExternal(`https://www.google.com/search?q=${encodeURIComponent(text)}`)
      }
    });
  };

  const sourceMenu = (payload: ContextMenuPayload): MenuEntry[] =>
    buildSourceMenu({
      hasSelection: host.sourceHasSelection() || Boolean(payload.selectionText),
      readOnly: host.isReadOnly(),
      payload,
      shortcut,
      actions: {
        native: (cmd) => void api()?.nativeEdit(cmd),
        action: (name, arg) => void host.dispatchAction(name, arg),
        replaceMisspelling: (w) => void api()?.replaceMisspelling(w),
        addWord: (w) => void api()?.addWordToDictionary(w),
        searchWeb: (text) => openExternal(`https://www.google.com/search?q=${encodeURIComponent(text)}`),
        exitSource: host.exitSourceMode
      }
    });

  // ---------------------------------------------------------------- sidebar
  const promptName = async (title: string, label: string, value: string, okLabel: string) => {
    const res = await showPromptDialog({ title, fields: [{ name: 'name', label, value }], okLabel, required: 'name' });
    return res?.name.trim() || null;
  };

  const sidebarMenu = (target: SidebarTarget): MenuEntry[] =>
    buildSidebarMenu({
      target,
      folderRoot: host.getFolderRoot(),
      viewMode: host.getViewMode(),
      actions: {
        open: host.openFile,
        openInNewWindow: (p) => void api()?.openFileInNewWindow(p),
        newFile: (dir) => void host.newFileIn(dir),
        newFolder: async (dir) => {
          const name = await promptName('새 폴더', '폴더 이름', '새 폴더', '만들기');
          if (!name) return;
          const res = await api()?.createFolder(dir, name);
          if (res?.error) host.notify('새 폴더', res.error);
          await host.refreshFolder();
        },
        rename: async (p) => {
          const name = await promptName('이름 바꾸기', '새 이름', baseName(p), '바꾸기');
          if (!name || name === baseName(p)) return;
          const res = await api()?.renamePath(p, name);
          if (!res || res.error || !res.filePath) {
            host.notify('이름 바꾸기 실패', res?.error ?? '알 수 없는 오류');
            return;
          }
          host.onPathRenamed(p, res.filePath);
          await host.refreshFolder();
        },
        duplicate: async (p) => {
          const res = await api()?.duplicatePath(p);
          if (res?.error) host.notify('복제 실패', res.error);
          await host.refreshFolder();
        },
        trash: async (p) => {
          const res = await api()?.trashPath(p);
          if (!res || res.cancelled) return;
          if (res.error) {
            host.notify('삭제 실패', res.error);
            return;
          }
          host.onPathTrashed(p);
          await host.refreshFolder();
        },
        properties: async (p) => {
          const st = await api()?.statFile(p);
          const lines = [`경로: ${p}`];
          if (st) {
            lines.push(`크기: ${st.size.toLocaleString()} 바이트`);
            lines.push(`만든 날짜: ${new Date(st.created).toLocaleString()}`);
            lines.push(`수정한 날짜: ${new Date(st.modified).toLocaleString()}`);
          }
          host.notify('속성', baseName(p), lines.join('\n'));
        },
        copyPath: (p) => void host.copyText(p),
        reveal: (p) => void api()?.revealInFolder(p),
        search: host.showSidebarSearch,
        refresh: () => void host.refreshFolder(),
        openFolder: host.openFolder,
        setViewMode: host.setViewMode
      }
    });

  // ---------------------------------------------------------------- outline / tabs
  const outlineMenu = (target: Element): MenuEntry[] => {
    const row = target.closest<HTMLElement>('.outline-item[data-pos]');
    const headings = host.getHeadings();
    const heading = row ? { pos: Number(row.dataset.pos), text: row.textContent ?? '' } : null;
    return buildOutlineMenu({
      heading,
      hasHeadings: headings.length > 0,
      readOnly: host.isReadOnly(),
      actions: {
        jump: host.jumpToHeading,
        copyText: (t) => void host.copyText(t),
        copyOutline: () => {
          const min = Math.min(...headings.map((h) => h.level));
          void host.copyText(headings.map((h) => `${'  '.repeat(h.level - min)}- ${h.text}`).join('\n'));
        },
        insertToc: () => host.dispatchFormat('toc'),
        showFiles: host.showSidebarFiles,
        togglePopover: host.toggleOutlinePopover
      }
    });
  };

  const tabMenu = (tabId: string): MenuEntry[] => {
    const tabs = host.getTabs();
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return [];
    return buildTabMenu({
      tab,
      tabCount: tabs.length,
      canReopenClosed: host.canReopenClosed(),
      actions: {
        close: host.closeTab,
        closeOthers: (id) => {
          for (const t of host.getTabs()) if (t.id !== id) host.closeTab(t.id);
        },
        closeRight: (id) => {
          const all = host.getTabs();
          const idx = all.findIndex((t) => t.id === id);
          for (const t of all.slice(idx + 1)) host.closeTab(t.id);
        },
        copyPath: (p) => void host.copyText(p),
        reveal: (p) => void api()?.revealInFolder(p),
        rename: (id) => {
          host.switchToTab(id);
          void host.dispatchAction('rename');
        },
        saveAs: host.saveTabAs,
        newTab: host.newTab,
        reopenClosed: () => void host.dispatchAction('reopenClosed')
      }
    });
  };

  // ---------------------------------------------------------------- routing
  const route = (payload: ContextMenuPayload): MenuEntry[] => {
    const target = document.elementFromPoint(payload.x, payload.y);
    if (!target) return [];
    if (target.closest('.ctx-menu, .modal-backdrop, .prompt-backdrop')) return [];

    // Plain inputs (find bar, sidebar search, dialogs) keep a minimal edit menu
    const input = target.closest('input, textarea');
    if (input && !target.closest('#source-host, #write')) {
      return buildSourceMenu({
        hasSelection: Boolean(payload.selectionText),
        readOnly: false,
        payload,
        shortcut,
        actions: {
          native: (cmd) => void api()?.nativeEdit(cmd),
          action: (name, arg) => void host.dispatchAction(name, arg),
          replaceMisspelling: (w) => void api()?.replaceMisspelling(w),
          addWord: (w) => void api()?.addWordToDictionary(w),
          searchWeb: () => undefined,
          exitSource: () => undefined
        }
      }).filter((e) => !(e.type === 'item' && (e.label.startsWith('소스 코드') || e.label.startsWith('일반 텍스트'))));
    }

    if (target.closest('#source-host')) return host.isSourceMode() ? sourceMenu(payload) : [];
    if (target.closest('#write')) return host.isSourceMode() ? [] : editorMenu(payload, target);

    const tabEl = target.closest<HTMLElement>('.tab-item[data-tab-id]');
    if (tabEl?.dataset.tabId) return tabMenu(tabEl.dataset.tabId);

    if (target.closest('#sidebar-pane-outline')) return outlineMenu(target);

    if (target.closest('#sidebar-pane-files')) {
      const row = target.closest<HTMLElement>('[data-path]');
      if (row?.dataset.path) {
        return sidebarMenu(row.dataset.kind === 'dir' ? { kind: 'dir', path: row.dataset.path } : { kind: 'file', path: row.dataset.path });
      }
      return sidebarMenu({ kind: 'blank' });
    }
    // Toolbar, status bar, banners, blank areas: no menu (and never "Inspect Element")
    return [];
  };

  api()?.onContextMenu?.((payload) => {
    const entries = route(payload);
    if (entries.length > 0) openMenu(entries, payload.x, payload.y);
  });
}
