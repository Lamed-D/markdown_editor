/**
 * @fileoverview Settings modal: filling the form from the current settings and saving it.
 */
import { resolveLocale, t } from '../../shared/i18n';
import {
  mergeAppSettings,
  normalizeSpellcheckLanguages,
  normalizeThemeId,
  type AppSettings,
  type LanguageSetting
} from '../../shared/settings';
import { systemLanguages } from './util';
import type { AppContext, SettingsModalApi } from './context';

export function createSettingsModal(ctx: AppContext): SettingsModalApi {
  const { settingsModal } = ctx.els;
  /** Lists the dictionaries this platform offers under the spellcheck language field. */
  const fillSpellLanguageHint = async () => {
    const hint = document.getElementById('spell-languages-hint');
    const options = document.getElementById('spell-language-options');
    const field = document.getElementById('set-spell-languages') as HTMLInputElement | null;
    const info = await window.editorAPI?.getSpellcheckLanguages?.().catch(() => null);
    if (!info || !hint || !options) return;
    if (info.osManaged) {
      hint.textContent = t('settings.spellLanguagesOs');
      if (field) field.disabled = true;
      return;
    }
    options.replaceChildren(
      ...info.available.map((code) => {
        const opt = document.createElement('option');
        opt.value = code;
        return opt;
      })
    );
    hint.textContent = info.available.length
      ? t('settings.spellLanguagesHint', { list: info.available.join(', ') })
      : '';
  };

  // Settings GUI Modal
  const openSettingsModal = async () => {
    if (!settingsModal) return;
    if (window.editorAPI?.getSettings) {
      ctx.currentSettings = await window.editorAPI.getSettings();
    }
    const setVal = (id: string, val: string) => {
      const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
      if (el) el.value = val;
    };
    const setChecked = (id: string, checked: boolean) => {
      const el = document.getElementById(id) as HTMLInputElement | null;
      if (el) el.checked = checked;
    };
    setVal('set-language', ctx.currentSettings.language ?? 'auto');
    setVal('set-theme', ctx.currentSettings.theme);
    setVal('set-font-family', ctx.currentSettings.fontFamily);
    setVal('set-font-size', String(ctx.currentSettings.fontSize));
    setChecked('set-final-newline', ctx.currentSettings.insertFinalNewline);
    setChecked('set-spellcheck', ctx.currentSettings.spellcheckEnabled);
    setVal('set-spell-languages', ctx.currentSettings.spellcheckLanguages.join(', '));
    void fillSpellLanguageHint();
    setChecked('set-smart-quotes', ctx.currentSettings.smartQuotes);
    setChecked('set-smart-dashes', ctx.currentSettings.smartDashes);
    setVal('set-image-action', ctx.currentSettings.imageInsertAction);
    setVal('set-image-folder', ctx.currentSettings.imageCopyFolder);
    setChecked('set-image-relative', ctx.currentSettings.imageUseRelativePath);
    setVal('set-image-upload-cmd', ctx.currentSettings.imageUploadCommand);
    setChecked('set-diagrams', ctx.currentSettings.enableDiagrams);
    setChecked('set-inline-html', ctx.currentSettings.enableInlineHtml);
    setChecked('set-math-autonum', ctx.currentSettings.autoNumberMath);
    setVal('set-code-linenums', ctx.currentSettings.codeLineNumbers);
    setVal('set-pandoc-path', ctx.currentSettings.pandocPath);
    setChecked('set-auto-save', ctx.currentSettings.autoSave);
    setChecked('set-version-history', ctx.currentSettings.versionHistory);
    setVal('set-version-history-max', String(ctx.currentSettings.versionHistoryMax));
    setChecked('set-check-updates', ctx.currentSettings.checkForUpdates);
    setVal('set-line-ending', ctx.currentSettings.defaultLineEnding);
    setVal('set-pdf-page-size', ctx.currentSettings.pdfPageSize);
    const trEl = document.getElementById('set-text-replacements') as HTMLTextAreaElement | null;
    if (trEl) trEl.value = ctx.currentSettings.textReplacements.map((r) => `${r.from} => ${r.to}`).join('\n');
    const kbEl = document.getElementById('set-keybinding-json') as HTMLTextAreaElement | null;
    if (kbEl) kbEl.value = JSON.stringify(ctx.currentSettings.keyBinding ?? {}, null, 2);
    void ctx.shortcutController.load(ctx.currentSettings.keyBinding ?? {});
    settingsModal.hidden = false;
  };

  const openSettingsPane = async (pane: string) => {
    await openSettingsModal();
    document.querySelector<HTMLButtonElement>(`.settings-nav-btn[data-settings-pane="${pane}"]`)?.click();
  };

  const install = () => {
    document.querySelectorAll<HTMLButtonElement>('.settings-nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pane = btn.dataset.settingsPane;
        document.querySelectorAll('.settings-nav-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
        document
          .querySelectorAll<HTMLElement>('.settings-pane')
          .forEach((p) => p.classList.toggle('is-active', p.dataset.settingsPane === pane));
      });
    });

    document.getElementById('btn-settings')?.addEventListener('click', () => void openSettingsModal());
    document.getElementById('settings-close-btn')?.addEventListener('click', () => {
      if (settingsModal) settingsModal.hidden = true;
    });
    document.getElementById('settings-cancel-btn')?.addEventListener('click', () => {
      if (settingsModal) settingsModal.hidden = true;
    });
    document.getElementById('btn-check-pandoc')?.addEventListener('click', async () => {
      const label = document.getElementById('pandoc-status-label');
      if (!window.editorAPI?.checkPandoc) {
        if (label) label.textContent = t('settings.pandocDesktopOnly');
        return;
      }
      const res = await window.editorAPI.checkPandoc();
      if (label) {
        label.textContent = res.available
          ? t('settings.pandocConnected', { version: res.version ?? '' })
          : t('settings.pandocNotFound');
      }
    });
    document.getElementById('btn-open-conf-file')?.addEventListener('click', () => {
      void window.editorAPI?.openSettingsFile();
    });
    document.getElementById('settings-save-btn')?.addEventListener('click', async () => {
      const getVal = (id: string) =>
        (document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null)?.value ?? '';
      const getChecked = (id: string) => Boolean((document.getElementById(id) as HTMLInputElement | null)?.checked);

      let keyBinding = ctx.currentSettings.keyBinding;
      const kbRaw = (document.getElementById('set-keybinding-json') as HTMLTextAreaElement | null)?.value ?? '{}';
      try {
        const parsed = JSON.parse(kbRaw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          keyBinding = parsed as Record<string, string>;
        }
      } catch {
        window.alert(t('settings.invalidKeyJson'));
        return;
      }

      const pickedTheme = getVal('set-theme');
      const pickedLanguage = getVal('set-language');
      const language: LanguageSetting = pickedLanguage === 'ko' || pickedLanguage === 'en' ? pickedLanguage : 'auto';
      const previousLanguage = ctx.currentSettings.language ?? 'auto';
      const nextPayload: Partial<AppSettings> = {
        language,
        theme: normalizeThemeId(pickedTheme),
        ...(pickedTheme !== ctx.currentSettings.theme ? { customTheme: '' } : {}),
        fontFamily: getVal('set-font-family') as AppSettings['fontFamily'],
        fontSize: Number(getVal('set-font-size')) || 16,
        insertFinalNewline: getChecked('set-final-newline'),
        spellcheckEnabled: getChecked('set-spellcheck'),
        spellcheckLanguages: normalizeSpellcheckLanguages(getVal('set-spell-languages')),
        smartQuotes: getChecked('set-smart-quotes'),
        smartDashes: getChecked('set-smart-dashes'),
        imageInsertAction: getVal('set-image-action') as AppSettings['imageInsertAction'],
        imageCopyFolder: getVal('set-image-folder') || 'assets',
        imageUseRelativePath: getChecked('set-image-relative'),
        imageUploadCommand: getVal('set-image-upload-cmd'),
        enableDiagrams: getChecked('set-diagrams'),
        enableInlineHtml: getChecked('set-inline-html'),
        autoNumberMath: getChecked('set-math-autonum'),
        codeLineNumbers: (getVal('set-code-linenums') || 'code') as AppSettings['codeLineNumbers'],
        pandocPath: getVal('set-pandoc-path'),
        autoSave: getChecked('set-auto-save'),
        versionHistory: getChecked('set-version-history'),
        versionHistoryMax: Number(getVal('set-version-history-max')) || 20,
        checkForUpdates: getChecked('set-check-updates'),
        defaultLineEnding: getVal('set-line-ending') === 'crlf' ? 'crlf' : 'lf',
        pdfPageSize: (getVal('set-pdf-page-size') || 'A4') as AppSettings['pdfPageSize'],
        textReplacements: parseTextReplacements(
          (document.getElementById('set-text-replacements') as HTMLTextAreaElement | null)?.value ?? ''
        ),
        keyBinding
      };

      if (window.editorAPI?.saveSettings) {
        const saved = await window.editorAPI.saveSettings(nextPayload);
        ctx.view.applyAllSettings(saved);
        void ctx.shortcutController.refresh();
      } else {
        const merged = mergeAppSettings({ ...ctx.currentSettings, ...nextPayload });
        localStorage.setItem('md_editor_settings_v1', JSON.stringify(merged));
        ctx.view.applyAllSettings(merged);
      }
      if (settingsModal) settingsModal.hidden = true;
      if (language !== previousLanguage) {
        // Electron: the main process broadcasts `locale:changed` to every window (handled below).
        // Browser / older preload without that event: reload this window ourselves.
        if (typeof window.editorAPI?.onLocaleChanged !== 'function') {
          void ctx.drafts.reloadForLocale(resolveLocale(language, systemLanguages()));
        }
      }
    });
  };

  return { openSettingsModal, openSettingsPane, install };
}

/** Parses "from => to" lines from the settings textarea into text replacement rules. */
export function parseTextReplacements(raw: string): AppSettings['textReplacements'] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const idx = line.indexOf('=>');
      if (idx <= 0) return null;
      const from = line.slice(0, idx).trim();
      const to = line.slice(idx + 2).trim();
      return from ? { from, to } : null;
    })
    .filter((r): r is { from: string; to: string } => r !== null);
}
