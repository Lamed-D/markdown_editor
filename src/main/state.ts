/**
 * @fileoverview Shared mutable state of the main process.
 */

import type { BrowserWindow } from 'electron';
import type { HelpGuideId } from '../shared/helpGuides';
import { DEFAULT_SETTINGS, mergeAppSettings, type AppSettings } from '../shared/settings';
import type { ShortcutEntry } from '../shared/shortcuts';
import type { WindowUiState } from './windows';

interface MainState {
  mainWindow: BrowserWindow | null;
  windowActivePaths: Map<number, string | null>;
  helpWindows: Map<HelpGuideId, BrowserWindow>;
  cachedSettings: AppSettings;
  /** Every customizable menu command of the current application menu (for the shortcut editor). */
  shortcutCatalog: ShortcutEntry[];
  recentFiles: string[];
  recentFolders: string[];
  cachedUserThemes: string[];
  closeAllowed: Set<number>;
  rendererReady: Set<number>;
  isQuitting: boolean;
  windowUiStates: Map<number, WindowUiState>;
}

/**
 * Mutable state shared by the main-process modules. One object, because an ES module `let`
 * export cannot be reassigned by the modules that import it.
 */
export const state: MainState = {
  mainWindow: null,
  windowActivePaths: new Map<number, string | null>(),
  helpWindows: new Map<HelpGuideId, BrowserWindow>(),
  cachedSettings: mergeAppSettings(DEFAULT_SETTINGS),
  shortcutCatalog: [],
  recentFiles: [],
  recentFolders: [],
  cachedUserThemes: [],
  closeAllowed: new Set<number>(),
  rendererReady: new Set<number>(),
  isQuitting: false,
  windowUiStates: new Map<number, WindowUiState>()
};
