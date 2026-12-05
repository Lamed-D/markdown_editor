/**
 * @fileoverview Files changed on disk (banner / silent reload) and Markdown files dropped on the
 * window.
 */
import { isDocumentFile } from '../../shared/fileView';
import { t } from '../../shared/i18n';
import { baseNameOf, notify } from './util';
import type { AppContext } from './context';

export function installFileChangeBanner(ctx: AppContext): void {
  const { tabs } = ctx;
  // External change banner ("file changed on disk")
  const changeBannerEl = document.getElementById('file-change-banner');
  const changeBannerText = document.getElementById('file-change-text');
  let changeBannerPath: string | null = null;
  const hideChangeBanner = () => {
    if (changeBannerEl) changeBannerEl.hidden = true;
    changeBannerPath = null;
  };
  document.getElementById('btn-file-change-reload')?.addEventListener('click', () => {
    const tab = tabs.find((t) => t.filePath === changeBannerPath);
    hideChangeBanner();
    if (tab) void ctx.tabsApi.reloadTabFromDisk(tab);
  });
  document.getElementById('btn-file-change-keep')?.addEventListener('click', hideChangeBanner);

  window.editorAPI?.onFileChangedOnDisk?.(({ filePath, deleted }) => {
    const tab = tabs.find((t) => t.filePath === filePath);
    if (!tab) return;
    if (!deleted && !tab.dirty) {
      // Unmodified documents silently follow the file on disk
      void ctx.tabsApi.reloadTabFromDisk(tab);
      return;
    }
    changeBannerPath = filePath;
    if (changeBannerText) {
      changeBannerText.textContent = deleted
        ? t('fileChange.deletedNamed', { title: tab.title })
        : t('fileChange.changedNamed', { title: tab.title });
    }
    document.getElementById('btn-file-change-reload')?.toggleAttribute('hidden', deleted);
    if (changeBannerEl) changeBannerEl.hidden = false;
  });
}

export function installFileDrop(ctx: AppContext): void {
  // Dropping Markdown files anywhere on the window opens them in tabs. (Image files dropped on
  // the document are inserted by the editor's own drop handler.)
  const droppedDocumentPaths = (event: DragEvent): string[] => {
    const getPath = window.editorAPI?.getPathForFile;
    if (!getPath) return [];
    return Array.from(event.dataTransfer?.files ?? [])
      .map((file) => getPath(file))
      .filter((filePath) => filePath && isDocumentFile(filePath));
  };
  window.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  });
  window.addEventListener(
    'drop',
    (event) => {
      const paths = droppedDocumentPaths(event);
      if (paths.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      void (async () => {
        for (const filePath of paths) {
          const res = await window.editorAPI?.readFile?.(filePath);
          if (!res) continue;
          if ('error' in res) {
            notify(t('dialog.reloadFailed'), t('dialog.cannotReadFile', { path: filePath }), res.error);
            continue;
          }
          ctx.tabsApi.openInTab({
            title: baseNameOf(filePath),
            filePath,
            content: res.content,
            encoding: res.encoding
          });
        }
      })();
    },
    true
  );
}
