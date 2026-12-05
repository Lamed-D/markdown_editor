/**
 * @fileoverview IPC for app and window lifecycle: UI state sync, the close guard, new windows and help.
 */

import { BrowserWindow, dialog } from 'electron';
import { isHelpGuideId } from '../../shared/helpGuides';
import { t } from '../../shared/i18n';
import { handleIpc } from '../security';
import {
  getTargetWindow,
  createWindow,
  openHelpGuideWindow,
  showAboutDialog,
  type WindowUiState,
  getUiState
} from '../windows';
import { buildMenu } from '../menu';
import { state } from '../state';

export function registerAppIpc(): void {
  handleIpc(
    'dialog:message',
    async (evt, payload: { title: string; message: string; detail?: string; type?: 'info' | 'warning' }) => {
      const win = BrowserWindow.fromWebContents(evt.sender) ?? getTargetWindow();
      const opts: Electron.MessageBoxOptions = {
        type: payload.type ?? 'info',
        title: payload.title,
        message: payload.message,
        detail: payload.detail,
        buttons: [t('dialog.ok')]
      };
      if (win) await dialog.showMessageBox(win, opts);
      else await dialog.showMessageBox(opts);
    }
  );

  handleIpc('state:sync', async (evt, partial: Partial<WindowUiState>) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (!win) return;
    const prev = getUiState(win);
    const next = { ...prev, ...partial };
    state.windowUiStates.set(win.id, next);
    if (prev.cleanView !== next.cleanView) {
      // Clean view hides the window menu bar too (Alt still shows it; shortcuts keep working).
      win.setAutoHideMenuBar(next.cleanView);
      win.setMenuBarVisibility(!next.cleanView);
    }
    if (JSON.stringify(prev) !== JSON.stringify(next) && BrowserWindow.getFocusedWindow() === win) buildMenu();
  });

  handleIpc('app:state.rendererReady', async (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (win) state.rendererReady.add(win.id);
  });

  handleIpc('app:askUnsaved', async (evt, names: string[]) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    const opts: Electron.MessageBoxOptions = {
      type: 'warning',
      title: t('unsaved.title'),
      message:
        names.length === 1
          ? t('unsaved.messageOne', { name: names[0] })
          : t('unsaved.messageMany', { count: names.length }),
      detail: names.length > 1 ? names.map((n) => `• ${n}`).join('\n') : t('unsaved.detail'),
      buttons: [t('unsaved.save'), t('unsaved.dontSave'), t('dialog.cancel')],
      defaultId: 0,
      cancelId: 2,
      noLink: true
    };
    const res = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
    return (['save', 'discard', 'cancel'] as const)[res.response] ?? 'cancel';
  });

  handleIpc('app:closeConfirmed', async (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (!win) return;
    state.closeAllowed.add(win.id);
    win.close();
  });

  handleIpc('app:closeCancelled', async () => {
    state.isQuitting = false;
  });

  handleIpc('app:newWindow', async () => {
    createWindow(undefined, { blank: true });
  });

  handleIpc('help:openGuide', async (_evt, guideId: string) => {
    if (isHelpGuideId(guideId)) {
      openHelpGuideWindow(guideId);
    }
  });

  handleIpc('help:showAbout', async () => {
    showAboutDialog();
  });
}
