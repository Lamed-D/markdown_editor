/**
 * @fileoverview Theme and user themes, chrome visibility (toolbar / tab bar / status bar), clean
 * view, focus / typewriter / read-only badges and applying settings.
 */
import { t } from '../../shared/i18n';
import { resolveDocStyle } from '../../shared/docStyle';
import { mergeAppSettings, normalizeThemeId, type AppSettings } from '../../shared/settings';
import { THEME_CHANGED_EVENT } from '../editor/nodeviews/codeBlockView';
import type { AppContext, EditorTab, ViewApi } from './context';

/** Creates the clean-view chrome (button + hint) right away; call after the editor exists. */
export function createView(ctx: AppContext): ViewApi {
  const { writeEl, themeSelectEl } = ctx.els;
  let sidebarBeforeClean = ctx.sidebarVisible;

  const syncModeBadges = () => {
    document.getElementById('badge-focus')?.classList.toggle('is-active', ctx.focusMode);
    document.getElementById('badge-typewriter')?.classList.toggle('is-active', ctx.typewriterMode);
    document.getElementById('badge-readonly')?.classList.toggle('is-active', ctx.readOnlyMode);
    ctx.tabsApi.syncUiState();
  };

  const setTheme = (theme: string) => {
    const normalized = normalizeThemeId(theme);
    document.documentElement.setAttribute('data-theme', normalized);
    if (themeSelectEl) themeSelectEl.value = normalized;
    ctx.currentSettings = { ...ctx.currentSettings, theme: normalized };
    localStorage.setItem('md_editor_theme_v1', normalized);
    window.dispatchEvent(new Event(THEME_CHANGED_EVENT));
  };

  /** Loads `<userData>/themes/<name>.css` on top of the built-in theme . */
  let appliedCustomTheme = '';
  const applyCustomTheme = async (name: string) => {
    if (name === appliedCustomTheme) return;
    appliedCustomTheme = name;
    let styleEl = document.getElementById('user-theme-css') as HTMLStyleElement | null;
    const css = name && window.editorAPI?.readUserTheme ? await window.editorAPI.readUserTheme(name) : null;
    if (!css) {
      styleEl?.remove();
      document.documentElement.removeAttribute('data-user-theme');
    } else {
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'user-theme-css';
        document.head.appendChild(styleEl);
      }
      styleEl.textContent = css;
      document.documentElement.setAttribute('data-user-theme', name);
    }
    window.dispatchEvent(new Event(THEME_CHANGED_EVENT));
  };

  const applyChromeVisibility = () => {
    const toolbarEl = document.querySelector<HTMLElement>('.app-toolbar');
    const footerEl = document.querySelector<HTMLElement>('.app-footer');
    const tabBarEl = document.getElementById('tab-bar');
    if (toolbarEl) toolbarEl.style.display = ctx.currentSettings.showToolbar && !ctx.cleanView ? '' : 'none';
    if (footerEl) footerEl.style.display = ctx.currentSettings.showStatusBar && !ctx.cleanView ? '' : 'none';
    if (tabBarEl) tabBarEl.style.display = ctx.currentSettings.showTabBar && !ctx.cleanView ? '' : 'none';
    document.body.classList.toggle('is-clean-view', ctx.cleanView);
  };

  // Clean view: a floating "show UI" button (faint until hovered) and a short hint on entering.
  const cleanExitBtn = document.createElement('button');
  cleanExitBtn.type = 'button';
  cleanExitBtn.className = 'clean-view-exit';
  cleanExitBtn.textContent = t('cleanView.showUi');
  cleanExitBtn.title = t('cleanView.showUiTip');
  document.body.appendChild(cleanExitBtn);
  const cleanHintEl = document.createElement('div');
  cleanHintEl.className = 'clean-view-hint';
  cleanHintEl.textContent = t('cleanView.hint');
  document.body.appendChild(cleanHintEl);
  let cleanHintTimer: number | null = null;

  const toggleCleanView = (force?: boolean) => {
    const next = force ?? !ctx.cleanView;
    if (next === ctx.cleanView) return;
    ctx.cleanView = next;
    if (ctx.cleanView) {
      sidebarBeforeClean = ctx.sidebarVisible;
      ctx.sidebar.applySidebarVisibility(false);
      cleanHintEl.classList.add('is-visible');
      if (cleanHintTimer !== null) window.clearTimeout(cleanHintTimer);
      cleanHintTimer = window.setTimeout(() => cleanHintEl.classList.remove('is-visible'), 2600);
    } else {
      cleanHintEl.classList.remove('is-visible');
      ctx.sidebar.applySidebarVisibility(sidebarBeforeClean);
    }
    applyChromeVisibility();
    ctx.tabsApi.syncUiState();
  };
  cleanExitBtn.addEventListener('click', () => toggleCleanView(false));

  // Late-bound so settings (declared earlier) can trigger a reload defined further below
  const reloadTabFromDiskRef: { current: ((tab: EditorTab) => Promise<void>) | null } = { current: null };

  /** Shows / hides one part of the UI (saved to settings, sidebar per window). */
  const setChromePart = async (part: 'toolbar' | 'tabBar' | 'statusBar' | 'sidebar', visible: boolean) => {
    if (part === 'sidebar') {
      ctx.sidebar.applySidebarVisibility(visible);
      return;
    }
    // Showing a part while everything is hidden leaves clean view first.
    if (visible && ctx.cleanView) toggleCleanView(false);
    const key = part === 'toolbar' ? 'showToolbar' : part === 'tabBar' ? 'showTabBar' : 'showStatusBar';
    const saved = await window.editorAPI?.saveSettings?.({ [key]: visible } as Partial<AppSettings>);
    applyAllSettings(saved ?? { ...ctx.currentSettings, [key]: visible });
  };

  const getViewState = () => ({
    clean: ctx.cleanView,
    toolbar: ctx.currentSettings.showToolbar && !ctx.cleanView,
    tabBar: ctx.currentSettings.showTabBar && !ctx.cleanView,
    statusBar: ctx.currentSettings.showStatusBar && !ctx.cleanView,
    sidebar: ctx.sidebarVisible
  });

  let lastDocMarkdown: string | null = null;
  const syncDocStyle = (markdown?: string) => {
    if (markdown !== undefined) lastDocMarkdown = markdown;
    const md = lastDocMarkdown ?? ctx.tabsApi.getActiveTab().content;
    const style = resolveDocStyle(md, ctx.currentSettings.documentStyle);
    if (style === 'default') writeEl.removeAttribute('data-doc-style');
    else writeEl.setAttribute('data-doc-style', style);
    if (ctx.currentSettings.studyHandwriting) writeEl.removeAttribute('data-study-hand');
    else writeEl.setAttribute('data-study-hand', 'off');
  };

  const applyAllSettings = (settings: AppSettings) => {
    const prevPreserve = ctx.currentSettings.preserveSingleLineBreak;
    ctx.currentSettings = mergeAppSettings(settings);
    if (prevPreserve !== ctx.currentSettings.preserveSingleLineBreak) {
      queueMicrotask(() => {
        const tab = ctx.tabsApi.getActiveTab();
        if (tab.filePath && !tab.dirty) void reloadTabFromDiskRef.current?.(tab);
      });
    }
    setTheme(ctx.currentSettings.theme);
    const writeFontMap: Record<AppSettings['fontFamily'], string> = {
      default: '',
      sansSerif: '-apple-system, BlinkMacSystemFont, "Segoe UI", "Malgun Gothic", sans-serif',
      serif: '"Noto Serif KR", Georgia, "Times New Roman", serif',
      monospace: 'var(--pm-monospace)'
    };
    writeEl.style.fontSize = `${ctx.currentSettings.fontSize}px`;
    writeEl.style.fontFamily = writeFontMap[ctx.currentSettings.fontFamily];
    syncDocStyle();
    ctx.editor.applySettings(ctx.currentSettings);
    void applyCustomTheme(ctx.currentSettings.customTheme);
    applyChromeVisibility();
    ctx.tabsApi.syncUiState();
  };

  const restoreSettings = () => {
    // Restore theme & user settings (conf.user.json)
    const savedTheme = localStorage.getItem('md_editor_theme_v1');
    if (savedTheme) setTheme(savedTheme);
    if (window.editorAPI?.getSettings) {
      void window.editorAPI.getSettings().then((loaded) => {
        applyAllSettings(loaded);
      });
    } else {
      try {
        const rawLocal = localStorage.getItem('md_editor_settings_v1');
        if (rawLocal) applyAllSettings(JSON.parse(rawLocal) as AppSettings);
      } catch {
        // Ignore invalid local settings
      }
    }
  };

  const installModeBadges = () => {
    // Mode badges & theme switcher
    document.getElementById('badge-focus')?.addEventListener('click', () => {
      ctx.focusMode = !ctx.focusMode;
      ctx.editor.setFocusMode(ctx.focusMode);
      syncModeBadges();
    });
    document.getElementById('badge-typewriter')?.addEventListener('click', () => {
      ctx.typewriterMode = !ctx.typewriterMode;
      ctx.editor.setTypewriterMode(ctx.typewriterMode);
      syncModeBadges();
    });
    document.getElementById('badge-readonly')?.addEventListener('click', () => {
      ctx.readOnlyMode = !ctx.readOnlyMode;
      ctx.editor.setReadOnly(ctx.readOnlyMode);
      syncModeBadges();
    });
    themeSelectEl?.addEventListener('change', () => {
      setTheme(themeSelectEl.value);
      void applyCustomTheme('');
      ctx.currentSettings = { ...ctx.currentSettings, customTheme: '' };
      void window.editorAPI?.saveSettings({ theme: normalizeThemeId(themeSelectEl.value), customTheme: '' });
    });
  };

  const installUserThemes = () => {
    // Theme options in the footer picker include user themes from <userData>/themes
    if (window.editorAPI?.listUserThemes && themeSelectEl) {
      void window.editorAPI.listUserThemes().then((names) => {
        if (names.length === 0) return;
        const group = document.createElement('optgroup');
        group.label = t('settings.userThemes');
        for (const name of names) {
          const opt = document.createElement('option');
          opt.value = `user:${name}`;
          opt.textContent = name;
          group.appendChild(opt);
        }
        themeSelectEl.appendChild(group);
        if (ctx.currentSettings.customTheme) themeSelectEl.value = `user:${ctx.currentSettings.customTheme}`;
      });
      themeSelectEl.addEventListener(
        'change',
        (e) => {
          if (!themeSelectEl.value.startsWith('user:')) return;
          e.stopImmediatePropagation();
          const name = themeSelectEl.value.slice(5);
          ctx.currentSettings = { ...ctx.currentSettings, customTheme: name };
          void applyCustomTheme(name);
          void window.editorAPI?.saveSettings({ customTheme: name });
        },
        { capture: true }
      );
    }
  };

  return {
    syncModeBadges,
    setTheme,
    applyCustomTheme,
    applyChromeVisibility,
    toggleCleanView,
    setChromePart,
    getViewState,
    applyAllSettings,
    syncDocStyle,
    reloadTabFromDiskRef,
    restoreSettings,
    installModeBadges,
    installUserThemes
  };
}
