/**
 * @fileoverview The export toast at the bottom of the window: what the running export is doing
 * (a bar when the amount is known, a moving bar while waiting) with a Cancel button, and when it
 * is done "Saved: name" with buttons to open the file or show it in its folder.
 */
import { t } from '../../shared/i18n';
import { baseNameOf } from './util';

interface ToastParts {
  root: HTMLElement;
  label: HTMLElement;
  bar: HTMLElement;
  cancel: HTMLButtonElement;
}

let toast: ToastParts | null = null;
let cancelling = false;
let doneTimer: ReturnType<typeof setTimeout> | undefined;

function removeToasts(): void {
  clearTimeout(doneTimer);
  document.querySelectorAll('.export-toast').forEach((el) => el.remove());
  toast = null;
}

function button(label: string, run: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'export-toast-btn';
  btn.textContent = label;
  btn.addEventListener('click', run);
  return btn;
}

/**
 * Shows or updates the progress toast. `ratio` null = amount unknown (moving bar);
 * `cancellable` false hides Cancel (a native dialog is open and cannot be stopped from here).
 */
export function showExportProgress(text: string, ratio: number | null, onCancel: () => void, cancellable = true): void {
  if (!toast || !toast.root.isConnected) {
    removeToasts();
    cancelling = false;
    const root = document.createElement('div');
    root.className = 'export-toast is-progress';
    root.setAttribute('role', 'status');
    root.setAttribute('aria-live', 'polite');
    const label = document.createElement('span');
    label.className = 'export-toast-label';
    const track = document.createElement('span');
    track.className = 'export-toast-track';
    const bar = document.createElement('span');
    bar.className = 'export-toast-bar';
    track.appendChild(bar);
    const cancel = button(t('common.cancel'), () => {
      cancel.disabled = true;
      cancelling = true;
      label.textContent = t('exportProgress.cancelling');
      onCancel();
    });
    root.append(label, track, cancel);
    document.body.appendChild(root);
    toast = { root, label, bar, cancel };
  }
  if (!cancelling) toast.label.textContent = text;
  toast.cancel.hidden = !cancellable;
  toast.root.classList.toggle('is-indeterminate', ratio === null);
  toast.bar.style.width = ratio === null ? '' : `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}

export function isExportCancelling(): boolean {
  return cancelling;
}

export function hideExportProgress(): void {
  if (toast) removeToasts();
}

/** A short note in the same place ("The export was cancelled."). */
export function showExportNote(text: string, ms = 4000): void {
  removeToasts();
  const root = document.createElement('div');
  root.className = 'export-toast';
  root.setAttribute('role', 'status');
  const label = document.createElement('span');
  label.className = 'export-toast-label';
  label.textContent = text;
  root.append(label);
  document.body.appendChild(root);
  doneTimer = setTimeout(() => root.remove(), ms);
}

/** "Saved: name" with Open / Show in Folder; stays a while, closes on ✕. */
export function showExportDone(filePath: string): void {
  removeToasts();
  const root = document.createElement('div');
  root.className = 'export-toast';
  root.setAttribute('role', 'status');
  const label = document.createElement('span');
  label.className = 'export-toast-label';
  label.textContent = t('exportProgress.saved', { name: baseNameOf(filePath) });
  label.title = filePath;
  const close = () => {
    clearTimeout(doneTimer);
    root.remove();
  };
  const open = button(t('exportProgress.open'), () => {
    void window.editorAPI?.openExported(filePath);
    close();
  });
  const reveal = button(t('exportProgress.reveal'), () => {
    void window.editorAPI?.revealInFolder(filePath);
    close();
  });
  const dismiss = button('✕', close);
  dismiss.classList.add('export-toast-close');
  dismiss.setAttribute('aria-label', t('common.close'));
  root.append(label, open, reveal, dismiss);
  document.body.appendChild(root);
  doneTimer = setTimeout(close, 10000);
}
