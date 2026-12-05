/**
 * @fileoverview Quick open modal: open tabs, recent files and the open folder's files.
 */
import { shortenPathStart } from '../../shared/fileView';
import { t } from '../../shared/i18n';
import { baseNameOf, escapeHtml } from './util';
import type { AppContext, QuickOpenApi } from './context';

export function createQuickOpen(ctx: AppContext): QuickOpenApi {
  const { tabs } = ctx;
  const { quickOpenBackdrop, quickOpenInput, quickOpenList } = ctx.els;
  // Quick Open Modal (#quick-open-overlay, Ctrl+P)
  interface QuickOpenCandidate {
    title: string;
    subtitle: string;
    tabId?: string;
    filePath?: string;
  }
  let quickOpenCandidates: QuickOpenCandidate[] = [];
  let quickOpenFiltered: QuickOpenCandidate[] = [];
  let quickOpenIdx = 0;

  const renderQuickOpenList = () => {
    if (!quickOpenList) return;
    quickOpenList.innerHTML = '';
    if (quickOpenFiltered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.textContent = t('quickOpen.noMatch');
      quickOpenList.appendChild(empty);
      return;
    }
    quickOpenFiltered.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `quick-open-item ${idx === quickOpenIdx ? 'is-active' : ''}`;
      btn.innerHTML = `<span>${escapeHtml(item.title)}</span><span class="quick-open-sub">${escapeHtml(shortenPathStart(item.subtitle))}</span>`;
      if (item.subtitle) btn.title = item.subtitle;
      btn.addEventListener('click', () => void activateQuickOpenItem(item));
      quickOpenList.appendChild(btn);
    });
  };

  const activateQuickOpenItem = async (item: QuickOpenCandidate) => {
    if (quickOpenBackdrop) quickOpenBackdrop.hidden = true;
    if (item.tabId) {
      ctx.tabsApi.switchToTab(item.tabId);
      return;
    }
    if (item.filePath && window.editorAPI?.readFolderFile) {
      const opened = await window.editorAPI.readFolderFile(item.filePath);
      if (opened) {
        ctx.tabsApi.openInTab({
          title: baseNameOf(opened.filePath),
          filePath: opened.filePath,
          content: opened.content,
          encoding: opened.encoding
        });
      }
    }
  };

  const openQuickOpenModal = async () => {
    if (!quickOpenBackdrop || !quickOpenInput) return;
    const seenPaths = new Set<string>();
    const candidates: QuickOpenCandidate[] = [];

    for (const tab of tabs) {
      if (tab.filePath) seenPaths.add(tab.filePath);
      candidates.push({
        title: tab.title,
        subtitle: tab.filePath ?? t('quickOpen.openTab'),
        tabId: tab.id
      });
    }
    for (const p of ctx.recentFilePaths) {
      if (!seenPaths.has(p)) {
        seenPaths.add(p);
        candidates.push({ title: baseNameOf(p), subtitle: p, filePath: p });
      }
    }
    if (ctx.currentFolderRoot && window.editorAPI?.listFolderFiles) {
      const folderFiles = await window.editorAPI.listFolderFiles(ctx.currentFolderRoot);
      for (const p of folderFiles) {
        if (!seenPaths.has(p)) {
          seenPaths.add(p);
          candidates.push({ title: baseNameOf(p), subtitle: p, filePath: p });
        }
      }
    }

    quickOpenCandidates = candidates;
    quickOpenFiltered = candidates;
    quickOpenIdx = 0;
    quickOpenInput.value = '';
    quickOpenBackdrop.hidden = false;
    renderQuickOpenList();
    quickOpenInput.focus();
  };

  const install = () => {
    quickOpenInput?.addEventListener('input', () => {
      const q = quickOpenInput.value.trim().toLowerCase();
      quickOpenFiltered = !q
        ? quickOpenCandidates
        : quickOpenCandidates.filter((c) => c.title.toLowerCase().includes(q) || c.subtitle.toLowerCase().includes(q));
      quickOpenIdx = 0;
      renderQuickOpenList();
    });

    quickOpenInput?.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        quickOpenIdx = Math.min(quickOpenFiltered.length - 1, quickOpenIdx + 1);
        renderQuickOpenList();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        quickOpenIdx = Math.max(0, quickOpenIdx - 1);
        renderQuickOpenList();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const target = quickOpenFiltered[quickOpenIdx];
        if (target) void activateQuickOpenItem(target);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (quickOpenBackdrop) quickOpenBackdrop.hidden = true;
        ctx.editor.view.focus();
      }
    });

    quickOpenBackdrop?.addEventListener('mousedown', (e) => {
      if (e.target === quickOpenBackdrop) {
        quickOpenBackdrop.hidden = true;
      }
    });
    document.getElementById('btn-quick-open')?.addEventListener('click', () => void openQuickOpenModal());
  };

  return { openQuickOpenModal, install };
}
