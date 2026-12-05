/**
 * @fileoverview "Version history" dialog: lists the saved versions of the current document,
 * previews the line diff between a version and the current text, and restores one.
 *
 * Restoring only replaces the editor content (the tab becomes modified); nothing is written
 * until the user saves, so a restore can be undone like any edit.
 */

import { diffLines, diffStats } from '../shared/lineDiff';
import { getLocale, t } from '../shared/i18n';

export interface HistoryVersion {
  id: string;
  time: number;
  size: number;
}

export interface HistoryDialogDeps {
  list: () => Promise<HistoryVersion[]>;
  read: (id: string) => Promise<string | null>;
  current: () => string;
}

/** Lines shown around each change in the preview; the rest collapses to "…". */
const CONTEXT = 3;

function formatTime(time: number): string {
  try {
    return new Date(time).toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'medium' });
  } catch {
    return new Date(time).toLocaleString();
  }
}

function renderDiff(target: HTMLElement, oldText: string, newText: string): void {
  target.replaceChildren();
  const lines = diffLines(oldText, newText);
  const { added, removed } = diffStats(lines);
  const stats = document.createElement('div');
  stats.className = 'history-diff-stats';
  stats.textContent =
    added === 0 && removed === 0
      ? t('history.same')
      : t('history.stats', { added: String(added), removed: String(removed) });
  target.appendChild(stats);
  if (added === 0 && removed === 0) return;

  const keep = new Uint8Array(lines.length);
  lines.forEach((l, i) => {
    if (l.op === 'same') return;
    for (let k = Math.max(0, i - CONTEXT); k <= Math.min(lines.length - 1, i + CONTEXT); k++) keep[k] = 1;
  });
  const pre = document.createElement('pre');
  pre.className = 'history-diff';
  let skipped = false;
  lines.forEach((l, i) => {
    if (!keep[i]) {
      if (!skipped) {
        const gap = document.createElement('div');
        gap.className = 'history-diff-gap';
        gap.textContent = '…';
        pre.appendChild(gap);
      }
      skipped = true;
      return;
    }
    skipped = false;
    const row = document.createElement('div');
    // "del" lines exist only in the old version, "add" lines only in the current text
    row.className = `history-diff-line is-${l.op}`;
    row.textContent = `${l.op === 'add' ? '+' : l.op === 'del' ? '-' : ' '} ${l.text}`;
    pre.appendChild(row);
  });
  target.appendChild(pre);
}

/** Resolves with the text of the version to restore, or null when closed. */
export function showHistoryDialog(deps: HistoryDialogDeps): Promise<string | null> {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop prompt-backdrop';
    const box = document.createElement('div');
    box.className = 'prompt-dialog history-dialog';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', t('history.title'));
    box.tabIndex = -1;

    const title = document.createElement('div');
    title.className = 'prompt-title';
    title.textContent = t('history.title');

    const body = document.createElement('div');
    body.className = 'history-body';
    const list = document.createElement('ul');
    list.className = 'history-list';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', t('history.title'));
    const preview = document.createElement('div');
    preview.className = 'history-preview';
    body.append(list, preview);

    const actions = document.createElement('div');
    actions.className = 'prompt-actions';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toolbar-btn';
    closeBtn.textContent = t('common.close');
    const restoreBtn = document.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.className = 'toolbar-btn settings-primary-btn';
    restoreBtn.textContent = t('history.restore');
    restoreBtn.disabled = true;
    actions.append(closeBtn, restoreBtn);

    box.append(title, body, actions);
    backdrop.appendChild(box);
    document.body.appendChild(backdrop);

    let selectedText: string | null = null;
    let token = 0;
    const finish = (result: string | null) => {
      backdrop.remove();
      resolve(result);
    };

    const select = async (item: HTMLLIElement, id: string) => {
      for (const li of list.querySelectorAll('li')) li.setAttribute('aria-selected', String(li === item));
      const mine = ++token;
      restoreBtn.disabled = true;
      selectedText = null;
      const text = await deps.read(id);
      if (mine !== token) return;
      if (text === null) {
        preview.textContent = t('history.readFailed');
        return;
      }
      selectedText = text;
      restoreBtn.disabled = text === deps.current();
      renderDiff(preview, text, deps.current());
    };

    void deps.list().then((versions) => {
      if (versions.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'history-empty';
        empty.textContent = t('history.empty');
        list.appendChild(empty);
        return;
      }
      for (const v of versions) {
        const li = document.createElement('li');
        li.className = 'history-item';
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', 'false');
        li.tabIndex = 0;
        li.dataset.id = v.id;
        li.textContent = formatTime(v.time);
        li.addEventListener('click', () => void select(li, v.id));
        li.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = (
              e.key === 'ArrowDown' ? li.nextElementSibling : li.previousElementSibling
            ) as HTMLLIElement | null;
            next?.focus();
            next?.click();
          }
        });
        list.appendChild(li);
      }
      const first = list.querySelector<HTMLLIElement>('li.history-item');
      first?.focus();
      first?.click();
    });

    restoreBtn.addEventListener('click', () => {
      if (selectedText !== null) finish(selectedText);
    });
    closeBtn.addEventListener('click', () => finish(null));
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) finish(null);
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(null);
      }
    });
    box.focus();
  });
}
