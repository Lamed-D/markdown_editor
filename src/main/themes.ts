/**
 * @fileoverview User theme CSS files in `<userData>/themes`.
 */

import { app } from 'electron';
import { mkdir, readdir, stat, writeFile } from 'fs/promises';
import { basename, extname, join } from 'path';
import { t } from '../shared/i18n';
import { isSafeThemeName } from '../shared/settings';
import { state } from './state';

// ---------------------------------------------------------------------------
// User themes
// ---------------------------------------------------------------------------

export function getThemesDir(): string {
  return join(app.getPath('userData'), 'themes');
}

export async function ensureThemesDir(): Promise<string> {
  const dir = getThemesDir();
  await mkdir(dir, { recursive: true });
  const readme = join(dir, 'README.txt');
  try {
    await stat(readme);
  } catch {
    await writeFile(readme, t('theme.readme').split('\n').join('\r\n'), 'utf8');
  }
  return dir;
}

export async function refreshUserThemes(): Promise<string[]> {
  try {
    const entries = await readdir(getThemesDir(), { withFileTypes: true });
    state.cachedUserThemes = entries
      .filter((e) => e.isFile() && extname(e.name).toLowerCase() === '.css')
      .map((e) => basename(e.name, extname(e.name)))
      .filter(isSafeThemeName)
      .sort((a, b) => a.localeCompare(b, 'ko'));
  } catch {
    state.cachedUserThemes = [];
  }
  return state.cachedUserThemes;
}
