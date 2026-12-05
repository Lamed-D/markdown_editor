/**
 * @fileoverview Sidebar footer (＋ / folder / ⋮ menu / outline toggle), file sort options, recent
 * folders and the status bar icons.
 */
import { FILE_SORT_MODES, type FileSortMode } from '../../shared/fileView';
import { t } from '../../shared/i18n';
import { iconSvg, sortIconSvg, type IconName } from '../ui/icons';
import { baseNameOf } from './util';
import { FILE_SORT_STORAGE_KEY, FILE_SORT_OPTS_STORAGE_KEY } from './session';
import type { AppContext } from './context';

export function installSidebarFooter(ctx: AppContext): void {
  const { reloadSession, fileSortOpts } = ctx;
  const { sidebarSearchInput } = ctx.els;
  // ---- sidebar footer (＋ / folder / ⋮ menu / outline toggle) & status bar icons ----
  const sbMenu = document.getElementById('sidebar-more-menu');
  const sbMoreBtn = document.getElementById('btn-sb-more');
  const closeSbMenu = () => {
    if (sbMenu) sbMenu.hidden = true;
    sbMoreBtn?.classList.remove('is-active');
  };
  const SORT_LABELS: Record<FileSortMode, [string, string, string]> = {
    natural: [t('sort.natural'), '1 → 9', '9 → 1'],
    name: [t('sort.name'), 'A → Z', 'Z → A'],
    modified: [t('sort.modified'), t('sort.newestFirst'), t('sort.oldestFirst')],
    created: [t('sort.created'), t('sort.newestFirst'), t('sort.oldestFirst')]
  };
  const syncSortButtons = () => {
    document.querySelectorAll<HTMLButtonElement>('.sb-sort-btn[data-sort]').forEach((b) => {
      const mode = b.dataset.sort as FileSortMode;
      const active = mode === ctx.fileSortMode;
      const reversed = active && fileSortOpts.reverse;
      b.classList.toggle('is-active', active);
      b.innerHTML = sortIconSvg(mode, reversed, 17);
      const [label, asc, desc] = SORT_LABELS[mode];
      b.removeAttribute('title');
      b.dataset.tip = active ? t('sort.activeTip', { label, direction: reversed ? desc : asc }) : label;
    });
    const groupBtn = document.getElementById('btn-sort-group');
    if (groupBtn) {
      groupBtn.innerHTML = iconSvg('groupFolders', 17);
      groupBtn.classList.toggle('is-active', fileSortOpts.groupFolders);
      groupBtn.removeAttribute('title');
      groupBtn.dataset.tip = fileSortOpts.groupFolders ? t('sidebar.groupFoldersOn') : t('sidebar.groupFoldersOff');
    }
  };
  const persistSort = () => {
    try {
      localStorage.setItem(FILE_SORT_STORAGE_KEY, ctx.fileSortMode);
      localStorage.setItem(FILE_SORT_OPTS_STORAGE_KEY, JSON.stringify(fileSortOpts));
    } catch {
      // Ignore storage errors
    }
  };
  const openFolderAt = async (dirPath: string) => {
    const res = await window.editorAPI?.openFolderPath?.(dirPath);
    if (!res) return;
    ctx.currentFolderRoot = res.rootPath;
    ctx.currentTree = res.tree;
    ctx.sidebar.applySidebarVisibility(true);
    ctx.sidebar.setSidebarTab('files');
    ctx.sidebar.renderFileTree();
  };
  ctx.sidebar.openFolderAtRef.current = openFolderAt;
  // Reopen the folder that was open before a language-change reload
  if (reloadSession?.folderRoot) void openFolderAt(reloadSession.folderRoot);
  const locMenu = document.getElementById('sidebar-location-menu');
  const footerFolderBtn = document.getElementById('sidebar-footer-folder');
  const closeLocMenu = () => {
    if (locMenu) locMenu.hidden = true;
    footerFolderBtn?.classList.remove('is-active');
  };
  const renderRecentFolders = async (hostId = 'sidebar-recent-folders') => {
    const host = document.getElementById(hostId);
    if (!host) return;
    host.innerHTML = '';
    const folders = (await window.editorAPI?.listRecentFolders?.()) ?? [];
    if (folders.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sb-recent-empty';
      empty.textContent = t('sidebar.noRecentFolders');
      host.appendChild(empty);
      return;
    }
    for (const dir of folders.slice(0, 8)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isCurrent = Boolean(ctx.currentFolderRoot && dir.toLowerCase() === ctx.currentFolderRoot.toLowerCase());
      btn.className = `sb-recent-item${isCurrent ? ' is-current' : ''}`;
      btn.title = dir;
      const name = document.createElement('span');
      name.className = 'sb-recent-name';
      name.innerHTML = iconSvg('folder', 14);
      name.append(` ${baseNameOf(dir)}`);
      btn.appendChild(name);
      btn.addEventListener('click', () => {
        closeSbMenu();
        closeLocMenu();
        void openFolderAt(dir);
      });
      host.appendChild(btn);
    }
  };
  sbMoreBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!sbMenu) return;
    const willOpen = sbMenu.hidden;
    sbMenu.hidden = !willOpen;
    sbMoreBtn.classList.toggle('is-active', willOpen);
    if (willOpen) {
      closeLocMenu();
      syncSortButtons();
      void renderRecentFolders();
    }
  });
  document.getElementById('btn-sb-more-close')?.addEventListener('click', closeSbMenu);
  document.addEventListener('mousedown', (e) => {
    const t = e.target as Node;
    if (sbMenu && !sbMenu.hidden && !sbMenu.contains(t) && !sbMoreBtn?.contains(t)) closeSbMenu();
    if (locMenu && !locMenu.hidden && !locMenu.contains(t) && !footerFolderBtn?.contains(t)) closeLocMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (sbMenu && !sbMenu.hidden) closeSbMenu();
    if (locMenu && !locMenu.hidden) closeLocMenu();
  });
  sbMenu?.querySelectorAll<HTMLButtonElement>('[data-sb-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.sbAction;
      closeSbMenu();
      if (action === 'newFile') {
        document.getElementById('btn-tree-new-file')?.click();
      } else if (action === 'search') {
        ctx.sidebar.applySidebarVisibility(true);
        ctx.sidebar.setSidebarTab('search');
        sidebarSearchInput?.focus();
      } else if (action === 'reveal') {
        const target = ctx.currentFolderRoot ?? ctx.tabsApi.getActiveTab().filePath;
        if (target) void window.editorAPI?.revealInFolder(target);
      }
      // openFolder / refresh are handled by their existing #btn-tree-* listeners
    });
  });
  document.querySelectorAll<HTMLButtonElement>('.sb-sort-btn[data-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.sort as FileSortMode;
      if (!FILE_SORT_MODES.includes(mode)) return;
      // Clicking the active order flips its direction; another order starts in its default direction
      if (mode === ctx.fileSortMode) fileSortOpts.reverse = !fileSortOpts.reverse;
      else {
        ctx.fileSortMode = mode;
        fileSortOpts.reverse = false;
      }
      persistSort();
      syncSortButtons();
      ctx.sidebar.renderFileTree();
    });
  });
  document.getElementById('btn-sort-group')?.addEventListener('click', () => {
    fileSortOpts.groupFolders = !fileSortOpts.groupFolders;
    persistSort();
    syncSortButtons();
    ctx.sidebar.renderFileTree();
  });
  syncSortButtons();
  footerFolderBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!locMenu) return;
    const willOpen = locMenu.hidden;
    closeSbMenu();
    locMenu.hidden = !willOpen;
    footerFolderBtn.classList.toggle('is-active', willOpen);
    if (willOpen) {
      locMenu.querySelectorAll<HTMLElement>('[data-needs-folder]').forEach((el) => {
        el.hidden = !ctx.currentFolderRoot;
      });
      void renderRecentFolders('sidebar-location-recent');
    }
  });
  locMenu?.querySelectorAll<HTMLButtonElement>('[data-loc-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.locAction;
      closeLocMenu();
      if (action === 'openFolder') void ctx.sidebar.triggerOpenFolder();
      else if (action === 'reveal' && ctx.currentFolderRoot)
        void window.editorAPI?.revealInFolder(ctx.currentFolderRoot);
      else if (action === 'refresh') document.getElementById('btn-tree-refresh')?.click();
    });
  });
  document.getElementById('btn-sb-outline')?.addEventListener('click', () => {
    const outlineActive = document.getElementById('sidebar-pane-outline')?.classList.contains('is-active');
    ctx.sidebar.setSidebarTab(outlineActive ? 'files' : 'outline');
    document.getElementById('btn-sb-outline')?.classList.toggle('is-active', !outlineActive);
  });
  // Static chrome buttons declare their glyph with data-icon; swap the text fallback for SVG
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    el.innerHTML = iconSvg(el.dataset.icon as IconName, 16);
  });
  document
    .getElementById('btn-status-sidebar')
    ?.addEventListener('click', () => ctx.sidebar.applySidebarVisibility(!ctx.sidebarVisible));
  document.getElementById('btn-status-source')?.addEventListener('click', () => ctx.source.toggleSourceMode());
  ctx.sidebar.applySidebarVisibility(ctx.sidebarVisible);
  ctx.sidebar.renderFileTree();
}
