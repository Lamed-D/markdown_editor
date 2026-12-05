/**
 * @fileoverview Sidebar: Markdown file list / folder tree, folder search, sidebar tabs and
 * visibility, opening folders and following folder changes on disk.
 */
import type { FileTreeNode, FolderSearchHit } from '../../preload/index';
import { flattenMarkdownFiles, sortFileTree, type FileViewMode } from '../../shared/fileView';
import { t } from '../../shared/i18n';
import { showPromptDialog } from '../promptDialog';
import { iconSvg } from '../ui/icons';
import { findMatchesInDoc, updateSearchQuery } from '../editor/plugins/searchPlugin';
import { baseNameOf, escapeHtml, notify } from './util';
import { FILE_VIEW_MODE_STORAGE_KEY } from './session';
import type { AppContext, SidebarApi } from './context';
import { retargetTabPaths } from './contextMenuWiring';

/** Drag data type of a sidebar item (its path), so OS file drops are told apart. */
const TREE_ITEM_MIME = 'application/x-md-editor-path';

export function createSidebar(ctx: AppContext): SidebarApi {
  const { fileSortOpts } = ctx;
  const {
    sidebarEl,
    sidebarResizerEl,
    fileTreeHostEl,
    sidebarFolderLabel,
    sidebarSearchInput,
    sidebarSearchResultsEl
  } = ctx.els;
  const collapsedDirs = new Set<string>();
  const btnFileViewList = document.getElementById('btn-file-view-list');
  const btnFileViewTree = document.getElementById('btn-file-view-tree');
  let sidebarSearchCase = false;
  let sidebarSearchRegex = false;

  const openFolderItem = async (filePath: string) => {
    const opened = await window.editorAPI?.readFolderFile(filePath);
    if (opened) {
      ctx.tabsApi.openInTab({
        title: baseNameOf(opened.filePath),
        filePath: opened.filePath,
        content: opened.content,
        encoding: opened.encoding
      });
      renderFileTree();
    }
  };

  // ---- Drag a file or folder onto a folder (or the empty tree area = the opened folder) ----
  const moveIntoFolder = async (srcPath: string, destDir: string) => {
    const res = await window.editorAPI?.movePathInto?.(srcPath, destDir);
    if (!res) return;
    if (res.error) {
      notify(t('sidebar.moveFailed'), res.error);
      return;
    }
    if (res.filePath && res.filePath !== srcPath) {
      if (collapsedDirs.has(srcPath)) {
        collapsedDirs.delete(srcPath);
        collapsedDirs.add(res.filePath);
      }
      retargetTabPaths(ctx, srcPath, res.filePath);
      await refreshFolderTree();
    }
  };
  const isTreeDrag = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes(TREE_ITEM_MIME));
  const clearDropMarks = () =>
    sidebarEl?.querySelectorAll('.is-drop-target').forEach((el) => el.classList.remove('is-drop-target'));
  const makeDraggable = (row: HTMLElement, path: string) => {
    row.draggable = true;
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData(TREE_ITEM_MIME, path);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    row.addEventListener('dragend', clearDropMarks);
  };
  const makeDropTarget = (el: HTMLElement, dirPath: () => string | null) => {
    el.addEventListener('dragover', (e) => {
      if (!isTreeDrag(e) || !dirPath()) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      if (!el.classList.contains('is-drop-target')) {
        clearDropMarks();
        el.classList.add('is-drop-target');
      }
    });
    el.addEventListener('dragleave', (e) => {
      if (!el.contains(e.relatedTarget as Node | null)) el.classList.remove('is-drop-target');
    });
    el.addEventListener('drop', (e) => {
      const src = e.dataTransfer?.getData(TREE_ITEM_MIME);
      const dest = dirPath();
      clearDropMarks();
      if (!isTreeDrag(e) || !src || !dest) return;
      e.preventDefault();
      e.stopPropagation();
      void moveIntoFolder(src, dest);
    });
  };
  // The whole Files pane (also the empty space below the tree) stands for the opened folder
  const filesPaneEl = document.getElementById('sidebar-pane-files') ?? fileTreeHostEl;
  if (filesPaneEl) makeDropTarget(filesPaneEl, () => (ctx.fileViewMode === 'tree' ? ctx.currentFolderRoot : null));

  const renderFileTreeNodes = (nodes: FileTreeNode[], depth: number): HTMLElement => {
    const ul = document.createElement('ul');
    ul.className = 'file-tree-list';
    for (const node of nodes) {
      const li = document.createElement('li');
      li.className = 'file-tree-entry';
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `file-tree-row ${node.path === ctx.tabsApi.getActiveTab().filePath ? 'is-selected' : ''}`;
      row.style.paddingLeft = `${8 + depth * 14}px`;
      row.dataset.path = node.path;
      row.dataset.kind = node.isDirectory ? 'dir' : 'file';
      makeDraggable(row, node.path);
      if (node.isDirectory) makeDropTarget(row, () => node.path);
      const nameSpan = document.createElement('span');
      nameSpan.className = 'file-tree-name';
      nameSpan.textContent = node.name;

      if (node.isDirectory) {
        const isCollapsed = collapsedDirs.has(node.path);
        row.innerHTML = `<span class="file-tree-caret">${iconSvg(isCollapsed ? 'caretRight' : 'caretDown', 13)}</span>${iconSvg(isCollapsed ? 'folder' : 'folderOpen', 15)}`;
        row.appendChild(nameSpan);
        row.addEventListener('click', () => {
          if (collapsedDirs.has(node.path)) collapsedDirs.delete(node.path);
          else collapsedDirs.add(node.path);
          renderFileTree();
        });
        li.appendChild(row);
        if (!isCollapsed && node.children && node.children.length > 0) {
          li.appendChild(renderFileTreeNodes(node.children, depth + 1));
        }
      } else {
        row.innerHTML = `<span class="file-tree-caret"></span>${iconSvg('file', 15)}`;
        row.appendChild(nameSpan);
        row.title = node.path;
        row.addEventListener('click', () => void openFolderItem(node.path));
        li.appendChild(row);
      }
      ul.appendChild(li);
    }
    return ul;
  };

  const renderMarkdownPathList = (rootPath: string): HTMLElement | null => {
    const items = flattenMarkdownFiles(ctx.currentTree, rootPath, ctx.fileSortMode, fileSortOpts);
    if (sidebarFolderLabel) {
      sidebarFolderLabel.textContent = `${baseNameOf(rootPath)} (${items.length})`;
      sidebarFolderLabel.title = rootPath;
    }
    if (items.length === 0) return null;

    const ul = document.createElement('ul');
    ul.className = 'md-path-list';
    const activePath = ctx.tabsApi.getActiveTab().filePath;
    for (const item of items) {
      const li = document.createElement('li');
      li.className = 'md-path-entry';

      const row = document.createElement('button');
      row.type = 'button';
      row.className = `md-path-item ${item.fullPath === activePath ? 'is-selected' : ''}`;
      row.title = item.fullPath;
      row.dataset.path = item.fullPath;
      row.dataset.kind = 'file';

      const titleEl = document.createElement('div');
      titleEl.className = 'md-path-title';
      const nameEl = document.createElement('span');
      nameEl.className = 'md-path-name';
      nameEl.textContent = item.stem;
      const extEl = document.createElement('span');
      extEl.className = 'md-path-ext';
      extEl.textContent = item.ext;
      titleEl.append(nameEl, extEl);

      const dirEl = document.createElement('div');
      dirEl.className = 'md-path-dir';
      dirEl.textContent = item.folderPath;

      row.append(titleEl, dirEl);
      row.addEventListener('click', () => void openFolderItem(item.fullPath));
      li.appendChild(row);
      ul.appendChild(li);
    }
    return ul;
  };

  const syncFileViewModeButtons = () => {
    btnFileViewList?.classList.toggle('is-active', ctx.fileViewMode === 'list');
    btnFileViewTree?.classList.toggle('is-active', ctx.fileViewMode === 'tree');
  };

  const setFileViewMode = (mode: FileViewMode) => {
    ctx.fileViewMode = mode;
    localStorage.setItem(FILE_VIEW_MODE_STORAGE_KEY, mode);
    syncFileViewModeButtons();
    renderFileTree();
  };

  /** Empty file pane: short hint, an "open folder" button and quick links to recent folders. */
  const renderNoFolderState = (): HTMLElement => {
    const box = document.createElement('div');
    box.className = 'sidebar-empty-state';
    const icon = document.createElement('div');
    icon.className = 'sidebar-empty-icon';
    icon.innerHTML = iconSvg('folderOpen', 30);
    const msg = document.createElement('div');
    msg.className = 'sidebar-empty-msg';
    msg.textContent = t('sidebar.noFolder');
    const hint = document.createElement('div');
    hint.className = 'sidebar-empty-hint';
    hint.textContent = t('sidebar.noFolderHint');
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'sidebar-empty-btn';
    openBtn.textContent = t('sidebar.openFolder');
    openBtn.addEventListener('click', () => void triggerOpenFolder());
    const recent = document.createElement('div');
    recent.className = 'sidebar-empty-recent';
    box.append(icon, msg, hint, openBtn, recent);
    void window.editorAPI?.listRecentFolders?.().then((folders) => {
      if (!folders || folders.length === 0) return;
      const title = document.createElement('div');
      title.className = 'sidebar-empty-recent-title';
      title.textContent = t('sidebar.recentLocations');
      recent.appendChild(title);
      for (const dir of folders.slice(0, 5)) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sb-recent-item';
        b.title = dir;
        const name = document.createElement('span');
        name.className = 'sb-recent-name';
        name.innerHTML = iconSvg('folder', 14);
        name.append(` ${baseNameOf(dir)}`);
        b.appendChild(name);
        b.addEventListener('click', () => void openFolderAtRef.current?.(dir));
        recent.appendChild(b);
      }
    });
    return box;
  };
  const openFolderAtRef: { current: ((dir: string) => Promise<void>) | null } = { current: null };

  /** Keeps the main process watching the open folder so outside changes reach the tree. */
  let lastWatchedFolder: string | null = null;
  const syncWatchedFolder = () => {
    if (ctx.currentFolderRoot === lastWatchedFolder) return;
    lastWatchedFolder = ctx.currentFolderRoot;
    void window.editorAPI?.watchFolder?.(ctx.currentFolderRoot);
  };

  const renderFileTree = () => {
    syncWatchedFolder();
    const footerFolder = document.getElementById('sidebar-footer-folder');
    if (footerFolder) {
      footerFolder.textContent = ctx.currentFolderRoot ? baseNameOf(ctx.currentFolderRoot) : t('sidebar.openFolder');
      footerFolder.title = ctx.currentFolderRoot ?? t('sidebar.location');
    }
    document.querySelector('.sidebar-footer')?.classList.toggle('no-folder', !ctx.currentFolderRoot);
    if (!fileTreeHostEl) return;
    fileTreeHostEl.innerHTML = '';
    if (!ctx.currentFolderRoot) {
      if (sidebarFolderLabel) {
        sidebarFolderLabel.textContent = '';
        sidebarFolderLabel.title = '';
      }
      fileTreeHostEl.appendChild(renderNoFolderState());
      return;
    }
    if (ctx.fileViewMode === 'list') {
      const listEl = renderMarkdownPathList(ctx.currentFolderRoot);
      if (!listEl) {
        const empty = document.createElement('div');
        empty.className = 'sidebar-empty';
        empty.textContent = t('sidebar.noMarkdownFiles');
        fileTreeHostEl.appendChild(empty);
        return;
      }
      fileTreeHostEl.appendChild(listEl);
      return;
    }
    if (sidebarFolderLabel) {
      sidebarFolderLabel.textContent = baseNameOf(ctx.currentFolderRoot);
      sidebarFolderLabel.title = ctx.currentFolderRoot;
    }
    if (ctx.currentTree.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.textContent = t('sidebar.noMarkdownFiles');
      fileTreeHostEl.appendChild(empty);
      return;
    }
    fileTreeHostEl.appendChild(renderFileTreeNodes(sortFileTree(ctx.currentTree, ctx.fileSortMode, fileSortOpts), 0));
  };

  const setSidebarTab = (tabName: 'files' | 'outline' | 'search') => {
    document.querySelectorAll<HTMLButtonElement>('.sidebar-tab-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.sidebarTab === tabName);
    });
    document.getElementById('sidebar-pane-files')?.classList.toggle('is-active', tabName === 'files');
    document.getElementById('sidebar-pane-outline')?.classList.toggle('is-active', tabName === 'outline');
    document.getElementById('sidebar-pane-search')?.classList.toggle('is-active', tabName === 'search');
  };

  const applySidebarVisibility = (visible: boolean) => {
    ctx.sidebarVisible = visible;
    if (sidebarEl) sidebarEl.style.display = visible ? 'flex' : 'none';
    if (sidebarResizerEl) sidebarResizerEl.style.display = visible ? 'block' : 'none';
    const statusSidebarBtn = document.getElementById('btn-status-sidebar');
    if (statusSidebarBtn) {
      statusSidebarBtn.innerHTML = iconSvg(visible ? 'chevronLeft' : 'chevronRight', 16);
      statusSidebarBtn.title = visible ? t('sidebar.hideTip') : t('sidebar.showTip');
    }
    ctx.tabsApi.syncUiState();
  };

  const runSidebarSearch = async () => {
    if (!sidebarSearchResultsEl || !sidebarSearchInput) return;
    const query = sidebarSearchInput.value.trim();
    sidebarSearchResultsEl.innerHTML = '';
    if (!query) return;

    if (ctx.currentFolderRoot && window.editorAPI?.searchFolder) {
      const hits: FolderSearchHit[] = await window.editorAPI.searchFolder(
        ctx.currentFolderRoot,
        query,
        sidebarSearchCase,
        sidebarSearchRegex
      );
      if (hits.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'sidebar-empty';
        empty.textContent = t('sidebar.noResults');
        sidebarSearchResultsEl.appendChild(empty);
        return;
      }
      for (const hit of hits) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'sidebar-search-hit';
        item.innerHTML = `<div class="hit-file">${escapeHtml(hit.fileName)} : ${hit.line}</div><div class="hit-preview">${escapeHtml(hit.preview)}</div>`;
        item.addEventListener('click', async () => {
          const opened = await window.editorAPI?.readFolderFile(hit.filePath);
          if (opened) {
            ctx.tabsApi.openInTab({
              title: baseNameOf(opened.filePath),
              filePath: opened.filePath,
              content: opened.content,
              encoding: opened.encoding
            });
            updateSearchQuery(ctx.editor.view, {
              query,
              caseSensitive: sidebarSearchCase,
              regex: sidebarSearchRegex,
              wholeWord: false
            });
          }
        });
        sidebarSearchResultsEl.appendChild(item);
      }
      return;
    }

    // Fallback: search inside current document
    const matches = findMatchesInDoc(ctx.editor.view.state.doc, {
      query,
      caseSensitive: sidebarSearchCase,
      regex: sidebarSearchRegex,
      wholeWord: false
    });
    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.textContent = t('sidebar.noResultsInDoc');
      sidebarSearchResultsEl.appendChild(empty);
      return;
    }
    for (const m of matches.slice(0, 80)) {
      const snippet = ctx.editor.view.state.doc.textBetween(
        Math.max(0, m.from - 12),
        Math.min(ctx.editor.view.state.doc.content.size, m.to + 24),
        ' '
      );
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'sidebar-search-hit';
      item.innerHTML = `<div class="hit-file">${escapeHtml(t('sidebar.currentDoc'))}</div><div class="hit-preview">${escapeHtml(snippet)}</div>`;
      item.addEventListener('click', () => {
        if (ctx.isSourceMode) ctx.source.toggleSourceMode();
        ctx.editor.scrollToPos(m.from - 1);
      });
      sidebarSearchResultsEl.appendChild(item);
    }
  };

  // Sidebar actions
  const triggerOpenFolder = async () => {
    const res = await window.editorAPI?.openFolder();
    if (res) {
      ctx.currentFolderRoot = res.rootPath;
      ctx.currentTree = res.tree;
      applySidebarVisibility(true);
      setSidebarTab('files');
      renderFileTree();
    }
  };

  const createFileIn = async (dir: string) => {
    if (!window.editorAPI?.createFolderFile) return;
    const res = await showPromptDialog({
      title: t('dialog.newFile'),
      fields: [{ name: 'name', label: t('dialog.fileName'), value: t('doc.newFileName') }],
      okLabel: t('common.create'),
      required: 'name'
    });
    const name = res?.name.trim();
    if (!name) return;
    const created = await window.editorAPI.createFolderFile(dir, name);
    if ('error' in created) {
      notify(t('dialog.newFile'), created.error);
      return;
    }
    if (ctx.currentFolderRoot) ctx.currentTree = await window.editorAPI.refreshFolder(ctx.currentFolderRoot);
    collapsedDirs.delete(dir);
    renderFileTree();
    ctx.tabsApi.openInTab({
      title: baseNameOf(created.filePath),
      filePath: created.filePath,
      content: created.content,
      encoding: created.encoding
    });
  };

  const refreshFolderTree = async () => {
    if (ctx.currentFolderRoot && window.editorAPI?.refreshFolder) {
      ctx.currentTree = await window.editorAPI.refreshFolder(ctx.currentFolderRoot);
    }
    renderFileTree();
  };
  // Files created, renamed or deleted outside the app (Explorer, other editors)
  let folderRefreshBusy = false;
  let folderRefreshQueued = false;
  const refreshTreeFromDisk = async () => {
    if (!ctx.currentFolderRoot || !window.editorAPI?.refreshFolder) return;
    if (folderRefreshBusy) {
      folderRefreshQueued = true;
      return;
    }
    folderRefreshBusy = true;
    try {
      const root = ctx.currentFolderRoot;
      const tree = await window.editorAPI.refreshFolder(root);
      // Skip the re-render (and its scroll/focus churn) when nothing visible changed
      if (root === ctx.currentFolderRoot && JSON.stringify(tree) !== JSON.stringify(ctx.currentTree)) {
        ctx.currentTree = tree;
        renderFileTree();
      }
    } finally {
      folderRefreshBusy = false;
      if (folderRefreshQueued) {
        folderRefreshQueued = false;
        void refreshTreeFromDisk();
      }
    }
  };

  const install = () => {
    // Sidebar tabs & resizer
    document.querySelectorAll<HTMLButtonElement>('.sidebar-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tabName = btn.dataset.sidebarTab as 'files' | 'outline' | 'search';
        if (tabName) setSidebarTab(tabName);
      });
    });

    if (sidebarResizerEl && sidebarEl) {
      sidebarResizerEl.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const startX = e.clientX;
        const startWidth = sidebarEl.getBoundingClientRect().width;
        const onMove = (mv: MouseEvent) => {
          const next = Math.max(180, Math.min(480, startWidth + (mv.clientX - startX)));
          sidebarEl.style.width = `${next}px`;
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    }

    // Sidebar actions
    document
      .getElementById('btn-sidebar-toggle')
      ?.addEventListener('click', () => applySidebarVisibility(!ctx.sidebarVisible));
    btnFileViewList?.addEventListener('click', () => setFileViewMode('list'));
    btnFileViewTree?.addEventListener('click', () => setFileViewMode('tree'));
    document.getElementById('btn-open-folder')?.addEventListener('click', triggerOpenFolder);
    document.getElementById('btn-tree-open-folder')?.addEventListener('click', triggerOpenFolder);
    document.getElementById('btn-tree-refresh')?.addEventListener('click', async () => {
      if (ctx.currentFolderRoot && window.editorAPI?.refreshFolder) {
        ctx.currentTree = await window.editorAPI.refreshFolder(ctx.currentFolderRoot);
        renderFileTree();
      }
    });
    document.getElementById('btn-tree-new-file')?.addEventListener('click', async () => {
      if (!ctx.currentFolderRoot || !window.editorAPI?.createFolderFile) {
        ctx.tabsApi.openInTab({ title: t('doc.untitled'), filePath: null, content: '' });
        return;
      }
      const res = await showPromptDialog({
        title: t('dialog.newFile'),
        fields: [{ name: 'name', label: t('dialog.fileName'), value: t('doc.newFileName') }],
        okLabel: t('common.create'),
        required: 'name'
      });
      const name = res?.name.trim();
      if (!name) return;
      const created = await window.editorAPI.createFolderFile(ctx.currentFolderRoot, name);
      if ('error' in created) {
        notify(t('dialog.newFile'), created.error);
        return;
      }
      ctx.currentTree = await window.editorAPI.refreshFolder(ctx.currentFolderRoot);
      renderFileTree();
      ctx.tabsApi.openInTab({
        title: baseNameOf(created.filePath),
        filePath: created.filePath,
        content: created.content,
        encoding: created.encoding
      });
    });

    // Sidebar search
    const sCaseBtn = document.getElementById('sidebar-search-case');
    const sRegexBtn = document.getElementById('sidebar-search-regex');
    sCaseBtn?.addEventListener('click', () => {
      sidebarSearchCase = !sidebarSearchCase;
      sCaseBtn.classList.toggle('is-active', sidebarSearchCase);
      void runSidebarSearch();
    });
    sRegexBtn?.addEventListener('click', () => {
      sidebarSearchRegex = !sidebarSearchRegex;
      sRegexBtn.classList.toggle('is-active', sidebarSearchRegex);
      void runSidebarSearch();
    });
    sidebarSearchInput?.addEventListener('input', () => void runSidebarSearch());
  };

  const installFolderWatch = () => {
    window.editorAPI?.onFolderChangedOnDisk?.(({ rootPath }) => {
      if (ctx.currentFolderRoot && rootPath === ctx.currentFolderRoot) void refreshTreeFromDisk();
    });
    // Safety net for drives where change notifications are unreliable (network shares, etc.)
    window.addEventListener('focus', () => void refreshTreeFromDisk());
  };

  return {
    openFolderItem,
    renderFileTree,
    setSidebarTab,
    applySidebarVisibility,
    setFileViewMode,
    syncFileViewModeButtons,
    triggerOpenFolder,
    createFileIn,
    refreshFolderTree,
    openFolderAtRef,
    install,
    installFolderWatch
  };
}
