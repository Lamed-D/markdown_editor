/**
 * @fileoverview Loading, saving and applying `conf.user.json`: UI language and spellchecker state.
 */

import { app, BrowserWindow, dialog } from 'electron';
import { join } from 'path';
import { getLocale, resolveLocale, setLocale, t, type Locale } from '../shared/i18n';
import { pickSpellcheckLanguages, type AppSettings } from '../shared/settings';
import { isValidAccelerator } from '../shared/shortcuts';
import { logError } from './log';
import { SettingsFile } from './settingsFile';
import { notifyLocaleChanged } from './windows';
import { buildMenu } from './menu';
import { state } from './state';

export function getSettingsPath(): string {
  return join(app.getPath('userData'), 'conf.user.json');
}

export const settingsFile = new SettingsFile(getSettingsPath, logError);

export async function loadUserSettings(): Promise<AppSettings> {
  state.cachedSettings = await settingsFile.load();
  return state.cachedSettings;
}

export function warnAboutSettingsBackup(): void {
  if (!settingsFile.backupPath) return;
  const backup = settingsFile.backupPath;
  settingsFile.backupPath = null;
  void dialog.showMessageBox({
    type: 'warning',
    title: t('settings.corruptTitle'),
    message: t('settings.corrupt'),
    detail: t('settings.corruptDetail', { path: backup }),
    buttons: [t('dialog.ok')]
  });
}

export async function saveUserSettings(next: Partial<AppSettings>): Promise<AppSettings> {
  if (next.keyBinding) {
    next = {
      ...next,
      keyBinding: Object.fromEntries(
        Object.entries(next.keyBinding).filter(([, v]) => v === '' || isValidAccelerator(String(v)))
      )
    };
  }
  // Not written while conf.user.json exists but cannot be read (see SettingsFile.save)
  state.cachedSettings = (await settingsFile.save(state.cachedSettings, next)).settings;
  warnAboutSettingsBackup();
  applySpellcheckerStateToAllWindows();
  const prevLocale = getLocale();
  const prevAppTitle = t('app.title');
  const nextLocale = resolveSettingsLocale();
  if (nextLocale !== prevLocale) setLocale(nextLocale);
  buildMenu();
  if (nextLocale !== prevLocale) notifyLocaleChanged(prevAppTitle);
  return state.cachedSettings;
}

/** UI language for the current settings (`auto` follows the OS display language). */
export function resolveSettingsLocale(): Locale {
  return resolveLocale(state.cachedSettings.language, app.getPreferredSystemLanguages());
}

export function applySpellcheckerState(win: BrowserWindow): void {
  try {
    const ses = win.webContents.session;
    ses.setSpellCheckerEnabled(state.cachedSettings.spellcheckEnabled);
    // macOS always uses the OS spellchecker, which picks languages by itself.
    if (process.platform === 'darwin') return;
    const languages = pickSpellcheckLanguages(
      state.cachedSettings.spellcheckLanguages,
      ses.availableSpellCheckerLanguages
    );
    if (languages.length > 0) ses.setSpellCheckerLanguages(languages);
  } catch {
    // Ignore if dictionary unavailable in test/headless environment
  }
}

function applySpellcheckerStateToAllWindows(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      applySpellcheckerState(win);
    }
  }
}

export async function toggleSetting(key: keyof AppSettings, value: unknown): Promise<void> {
  const next = await saveUserSettings({ [key]: value } as Partial<AppSettings>);
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('menu:settingsUpdated', next);
  }
}
