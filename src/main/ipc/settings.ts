/**
 * @fileoverview IPC for settings, the shortcut catalog and user themes.
 */

import { BrowserWindow, shell } from 'electron';
import { mkdir, readFile, stat, writeFile } from 'fs/promises';
import { dirname, join } from 'path';
import { isSafeThemeName, type AppSettings } from '../../shared/settings';
import { handleIpc, confirmCommandSettings } from '../security';
import { getSettingsPath, settingsFile, saveUserSettings } from '../appSettings';
import { getThemesDir, refreshUserThemes } from '../themes';
import { state } from '../state';

export function registerSettingsIpc(): void {
  handleIpc('shortcuts:list', async () => state.shortcutCatalog);

  handleIpc('themes:list', async () => refreshUserThemes());

  handleIpc('themes:read', async (_evt, name: string) => {
    if (typeof name !== 'string' || !isSafeThemeName(name)) return null;
    try {
      return await readFile(join(getThemesDir(), `${name}.css`), 'utf8');
    } catch {
      return null;
    }
  });

  handleIpc('settings:get', async () => {
    return state.cachedSettings;
  });

  handleIpc('settings:save', async (evt, next: Partial<AppSettings>) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    const saved = await saveUserSettings(await confirmCommandSettings(win, { ...next }));
    // The window that saved applies the result itself; the others have to be told
    for (const other of BrowserWindow.getAllWindows()) {
      if (other !== win && !other.isDestroyed()) other.webContents.send('menu:settingsUpdated', saved);
    }
    return saved;
  });

  handleIpc('settings:openFile', async () => {
    const settingsPath = getSettingsPath();
    try {
      await stat(settingsPath);
    } catch {
      // A file that exists but could not be read must not be replaced by the defaults
      if (!settingsFile.unreadable) {
        await mkdir(dirname(settingsPath), { recursive: true });
        await writeFile(settingsPath, JSON.stringify(state.cachedSettings, null, 2), 'utf8');
      }
    }
    shell.showItemInFolder(settingsPath);
    return settingsPath;
  });
}
