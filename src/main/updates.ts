/**
 * @fileoverview Asks GitHub for a newer release: from the Help menu, or once a day at startup
 * when "check for updates" is on. A newer version is offered as a link to its release page.
 */

import { app, BrowserWindow, dialog, net, shell } from 'electron';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { t } from '../shared/i18n';
import { writeFileAtomic } from './fsSafe';
import { logError } from './log';
import { state } from './state';
import { checkForUpdate, isUpdateCheckDue, RELEASES_PAGE, type UpdateCheckResult } from './updateCheck';
import { getTargetWindow } from './windows';

function stampPath(): string {
  return join(app.getPath('userData'), 'update-check.json');
}

async function lastCheckTime(): Promise<number> {
  try {
    const raw = JSON.parse(await readFile(stampPath(), 'utf8')) as { lastCheck?: unknown };
    return typeof raw.lastCheck === 'number' ? raw.lastCheck : 0;
  } catch {
    return 0;
  }
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await net.fetch(url, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': `markdown-editor/${app.getVersion()}` },
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function runUpdateCheck(): Promise<UpdateCheckResult> {
  const result = await checkForUpdate(app.getVersion(), fetchJson);
  if (result.status !== 'error') {
    await writeFileAtomic(stampPath(), JSON.stringify({ lastCheck: Date.now() })).catch((err) =>
      logError('update:stamp', err)
    );
  }
  return result;
}

async function offerUpdate(win: BrowserWindow | null, result: UpdateCheckResult & { status: 'update' }) {
  const opts: Electron.MessageBoxOptions = {
    type: 'info',
    title: t('update.title'),
    message: t('update.available', { version: result.latest.version }),
    detail: t('update.current', { version: result.current }),
    buttons: [t('update.openPage'), t('update.later')],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  };
  const res = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  if (res.response === 0) await shell.openExternal(result.latest.url || RELEASES_PAGE);
}

/** Help → Check for Updates: always reports the outcome. */
export async function checkForUpdatesInteractive(): Promise<void> {
  const win = getTargetWindow();
  const result = await runUpdateCheck();
  if (result.status === 'update') return offerUpdate(win, result);
  const opts: Electron.MessageBoxOptions =
    result.status === 'current'
      ? {
          type: 'info',
          title: t('update.title'),
          message: t('update.upToDate', { version: result.current }),
          buttons: [t('dialog.ok')]
        }
      : {
          type: 'warning',
          title: t('update.title'),
          message: t('update.failed'),
          detail: result.message,
          buttons: [t('dialog.ok')]
        };
  if (win) await dialog.showMessageBox(win, opts);
  else await dialog.showMessageBox(opts);
}

/** Startup: only when the setting is on and the last check is a day old; silent unless newer. */
export async function scheduledUpdateCheck(): Promise<void> {
  if (!state.cachedSettings.checkForUpdates || !app.isPackaged) return;
  if (!isUpdateCheckDue(await lastCheckTime(), Date.now())) return;
  const result = await runUpdateCheck();
  if (result.status === 'update') await offerUpdate(getTargetWindow(), result);
  else if (result.status === 'error') logError('update:check', new Error(result.message));
}
