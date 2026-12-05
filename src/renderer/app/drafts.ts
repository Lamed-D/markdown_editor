/**
 * @fileoverview Unsaved-draft persistence and the restore banner, the unsaved-changes close guard
 * and the reload for a UI language change (tabs carried over in sessionStorage).
 */
import { getLocale, isLocale, resolveLocale, t, type Locale } from '../../shared/i18n';
import type { LanguageSetting } from '../../shared/settings';
import { systemLanguages, notify } from './util';
import { DRAFT_STORAGE_KEY, RELOAD_SESSION_KEY, type DraftSnapshot, type ReloadSessionSnapshot } from './session';
import type { AppContext, DraftsApi } from './context';

export function createDrafts(ctx: AppContext): DraftsApi {
  const { tabs, initialDoc, reloadSession } = ctx;
  const { draftBannerEl } = ctx.els;
  let draftSaveTimer: number | null = null;

  const scheduleDraftPersist = () => {
    if (initialDoc.isGuide) return;
    if (draftSaveTimer !== null) window.clearTimeout(draftSaveTimer);
    draftSaveTimer = window.setTimeout(() => {
      const current = ctx.tabsApi.getActiveTab();
      current.content = ctx.tabsApi.getCurrentMarkdown();
      const unsaved = tabs
        .filter((t) => t.dirty && !t.isGuide)
        .map((t) => ({ title: t.title, filePath: t.filePath, content: t.content }));
      if (unsaved.length > 0) {
        const snapshot: DraftSnapshot = { savedAt: Date.now(), tabs: unsaved };
        localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(snapshot));
      } else {
        localStorage.removeItem(DRAFT_STORAGE_KEY);
      }
    }, 1000);
  };

  // ---- UI language change: reload the window without losing any open tab or unsaved edit ----
  let reloadingForLocale = false;
  const reloadForLocale = async (nextLocale?: Locale) => {
    if (reloadingForLocale) return;
    let target = nextLocale;
    if (!target) {
      let setting: LanguageSetting = ctx.currentSettings.language ?? 'auto';
      try {
        if (window.editorAPI?.getSettings) setting = (await window.editorAPI.getSettings()).language ?? setting;
      } catch {
        // keep the last known setting
      }
      target = resolveLocale(setting, systemLanguages());
    }
    if (target === getLocale()) return;

    ctx.tabsApi.getActiveTab().content = ctx.tabsApi.getCurrentMarkdown();
    const draftBannerPending = Boolean(draftBannerEl && !draftBannerEl.hidden);
    // Help windows only hold guides; anything the user typed into another tab there is not
    // covered by draft recovery, so ask for a restart instead of reloading in that case.
    const hasUserWork = tabs.some((tab) => !tab.isGuide && tab.dirty);
    if (initialDoc.isGuide && hasUserWork) {
      notify(t('settings.language'), t('settings.languageRestart'));
      return;
    }
    if (!initialDoc.isGuide) {
      // Keep every real document; a clean untitled tab holds nothing worth carrying over
      const kept = tabs.filter((tab) => !tab.isGuide && (tab.dirty || tab.filePath));
      const activeTab = ctx.tabsApi.getActiveTab();
      const snapshot: ReloadSessionSnapshot = {
        savedAt: Date.now(),
        activeIndex: Math.max(0, kept.indexOf(activeTab)),
        folderRoot: ctx.currentFolderRoot,
        pendingDraftBanner: draftBannerPending,
        tabs: kept.map((tab) => ({
          title: tab.title,
          filePath: tab.filePath,
          content: tab.content,
          dirty: tab.dirty,
          lineEnding: tab.lineEnding,
          encoding: tab.encoding
        }))
      };
      try {
        const json = JSON.stringify(snapshot);
        sessionStorage.setItem(RELOAD_SESSION_KEY, json);
        if (sessionStorage.getItem(RELOAD_SESSION_KEY) !== json) throw new Error('session storage unavailable');
      } catch {
        // Cannot carry the tabs over safely: apply the language on the next start instead
        notify(t('settings.language'), t('settings.languageRestart'));
        return;
      }
      // Also flush the crash-recovery drafts now (scheduleDraftPersist is debounced), unless an
      // older draft set is still waiting in the banner — overwriting it would lose those drafts.
      if (!draftBannerPending) {
        if (draftSaveTimer !== null) window.clearTimeout(draftSaveTimer);
        draftSaveTimer = null;
        try {
          const unsaved = tabs
            .filter((tab) => tab.dirty && !tab.isGuide)
            .map((tab) => ({ title: tab.title, filePath: tab.filePath, content: tab.content }));
          if (unsaved.length > 0) {
            localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ savedAt: Date.now(), tabs: unsaved }));
          }
        } catch {
          // The session snapshot above already holds the same content
        }
      }
    }
    reloadingForLocale = true;
    // `?lang=` wins in initLocale, so point it at the new language before reloading
    const url = new URL(window.location.href);
    url.searchParams.set('lang', target);
    window.location.replace(url.toString());
  };

  const installDraftBanner = () => {
    // Check unsaved draft snapshot. After a language-change reload the open tabs (including their
    // unsaved edits) were already restored from the reload snapshot, so the banner is only shown
    // again when it was still pending (not restored/dismissed) before the reload.
    if (!initialDoc.isGuide && (!reloadSession || reloadSession.pendingDraftBanner)) {
      try {
        const rawDraft = localStorage.getItem(DRAFT_STORAGE_KEY);
        if (rawDraft) {
          const parsed = JSON.parse(rawDraft) as DraftSnapshot;
          if (parsed.tabs && parsed.tabs.length > 0 && draftBannerEl) {
            draftBannerEl.hidden = false;
            document.getElementById('btn-draft-restore')?.addEventListener('click', async () => {
              draftBannerEl.hidden = true;
              for (const d of parsed.tabs) {
                // Re-read the file a draft belongs to: the main process then knows its encoding
                // and what is on disk, so saving the draft keeps both checks working
                let encoding: string | undefined;
                if (d.filePath && window.editorAPI?.readFile) {
                  try {
                    const onDisk = await window.editorAPI.readFile(d.filePath);
                    if (!('error' in onDisk)) encoding = onDisk.encoding;
                  } catch {
                    // File gone or unreadable: the draft is still restored
                  }
                }
                ctx.tabsApi.openInTab({
                  title: d.title,
                  filePath: d.filePath,
                  content: d.content,
                  encoding,
                  dirty: true
                });
              }
            });
            document.getElementById('btn-draft-dismiss')?.addEventListener('click', () => {
              localStorage.removeItem(DRAFT_STORAGE_KEY);
              draftBannerEl.hidden = true;
            });
          }
        }
      } catch {
        localStorage.removeItem(DRAFT_STORAGE_KEY);
      }
    }
  };

  const installCloseGuard = () => {
    // Unsaved-changes guard when the window closes or the app quits
    window.editorAPI?.onQueryClose?.(async () => {
      if (ctx.isSourceMode) ctx.tabsApi.getActiveTab().content = ctx.tabsApi.getCurrentMarkdown();
      const dirtyTabs = tabs.filter((t) => t.dirty && !t.isGuide);
      if (dirtyTabs.length === 0) {
        void window.editorAPI?.confirmClose();
        return;
      }
      const choice = await window.editorAPI!.askUnsaved(dirtyTabs.map((t) => t.title));
      if (choice === 'cancel') {
        void window.editorAPI?.cancelClose();
        return;
      }
      if (choice === 'save') {
        for (const tab of dirtyTabs) {
          if (tab.id !== ctx.activeTabId) ctx.tabsApi.switchToTab(tab.id);
          const ok = await ctx.tabsApi.saveTab(tab, false);
          if (!ok) {
            void window.editorAPI?.cancelClose();
            return;
          }
        }
      }
      localStorage.removeItem(DRAFT_STORAGE_KEY);
      void window.editorAPI?.confirmClose();
    });
  };

  const installLocaleReload = () => {
    window.editorAPI?.onLocaleChanged?.((locale) => void reloadForLocale(isLocale(locale) ? locale : undefined));
  };

  return { scheduleDraftPersist, reloadForLocale, installDraftBanner, installCloseGuard, installLocaleReload };
}
