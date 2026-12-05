/**
 * @fileoverview User-customizable keyboard shortcuts (Settings → 단축키).
 *
 * - Shortcut editor: lists every menu command with its current key, records a new key combination
 *   on click, resets/clears keys, filters, and warns about conflicts. The result is written to the
 *   `keyBinding` JSON textarea, which the existing "저장 및 적용" flow saves to `conf.user.json`;
 *   the main process then rebuilds the menu with the new accelerators.
 * - Key guard: the editor itself also handles some keys (Ctrl+B, F8, Ctrl+F …). Once the user moves
 *   a command to another key, the old built-in key must stop working, and a key the user assigned
 *   must reach the native menu instead of an editor keymap. A capture-phase listener enforces that.
 */

import { t } from '../shared/i18n';
import {
  acceleratorFromEvent,
  computeKeyOverrides,
  effectiveAccelerator,
  findShortcutConflicts,
  isTypingKey,
  normalizeAccelerator,
  type ShortcutEntry
} from '../shared/shortcuts';

interface ShortcutApi {
  listShortcuts?: () => Promise<ShortcutEntry[]>;
}

export interface ShortcutController {
  /** Reloads the catalog from the main process (call after settings are saved). */
  refresh: () => Promise<void>;
  /** Fills the editor with the saved `keyBinding` (call when the settings dialog opens). */
  load: (keyBinding: Record<string, string>) => Promise<void>;
}

export function createShortcutController(api: ShortcutApi | undefined): ShortcutController {
  let catalog: ShortcutEntry[] = [];
  let overrides = computeKeyOverrides([]);
  let draft: Record<string, string> = {};
  let recordingLabel: string | null = null;
  let cancelRecording: (() => void) | null = null;

  const listEl = document.getElementById('kb-list');
  const searchEl = document.getElementById('kb-search') as HTMLInputElement | null;
  const onlyCustomEl = document.getElementById('kb-only-custom') as HTMLInputElement | null;
  const conflictsEl = document.getElementById('kb-conflicts');
  const jsonEl = document.getElementById('set-keybinding-json') as HTMLTextAreaElement | null;

  // ---------------------------------------------------------------- key guard
  window.addEventListener(
    'keydown',
    (e) => {
      if (recordingLabel || e.isComposing || e.keyCode === 229) return;
      const acc = acceleratorFromEvent(e);
      if (!acc) return;
      if (overrides.menuOwned.has(acc)) {
        // Let the native menu accelerator run it; keep editor keymaps from consuming the key
        e.stopImmediatePropagation();
      } else if (overrides.released.has(acc)) {
        // Built-in key the user moved/removed: do nothing
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true
  );

  const refresh = async () => {
    catalog = (await api?.listShortcuts?.()) ?? [];
    overrides = computeKeyOverrides(catalog);
  };

  // ---------------------------------------------------------------- editor helpers
  const entryFor = (label: string) => catalog.find((e) => e.label === label);
  /** Translated command name for display; `label` stays the stable `keyBinding` key. */
  const displayName = (label: string) => entryFor(label)?.display ?? label;
  const currentAcc = (entry: ShortcutEntry) => effectiveAccelerator(entry.label, entry.defaultAcc, draft);
  const isCustom = (entry: ShortcutEntry) => Object.prototype.hasOwnProperty.call(draft, entry.label);

  const syncJson = () => {
    if (jsonEl) jsonEl.value = JSON.stringify(draft, null, 2);
  };

  const setHint = (row: HTMLElement | null, text: string) => {
    const hint = row?.querySelector<HTMLElement>('.kb-hint');
    if (hint) hint.textContent = text;
  };

  const assign = (label: string, acc: string) => {
    const entry = entryFor(label);
    if (!entry) return;
    const normalized = normalizeAccelerator(acc);
    if (normalized === normalizeAccelerator(entry.defaultAcc)) {
      delete draft[label];
    } else {
      draft[label] = normalized;
    }
    syncJson();
    render();
  };

  const clear = (label: string) => {
    const entry = entryFor(label);
    if (!entry) return;
    if (!entry.defaultAcc) delete draft[label];
    else draft[label] = '';
    syncJson();
    render();
  };

  const reset = (label: string) => {
    delete draft[label];
    syncJson();
    render();
  };

  const startRecording = (label: string, keyBtn: HTMLButtonElement, row: HTMLElement) => {
    cancelRecording?.();
    recordingLabel = label;
    keyBtn.classList.add('is-recording');
    keyBtn.textContent = t('kb.pressKey');
    setHint(row, '');

    const stop = () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onOutside, true);
      recordingLabel = null;
      cancelRecording = null;
    };
    const onOutside = (ev: MouseEvent) => {
      if (ev.target !== keyBtn) {
        stop();
        render();
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      // Swallow everything while recording, including menu accelerators
      ev.preventDefault();
      ev.stopImmediatePropagation();
      const noMods = !ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.metaKey;
      if (ev.key === 'Escape' && noMods) {
        stop();
        render();
        return;
      }
      if ((ev.key === 'Backspace' || ev.key === 'Delete') && noMods) {
        stop();
        clear(label);
        return;
      }
      const acc = acceleratorFromEvent(ev);
      if (!acc) {
        // Only modifiers so far: show live preview
        const mods = [ev.ctrlKey && 'Ctrl', ev.altKey && 'Alt', ev.shiftKey && 'Shift', ev.metaKey && 'Super'].filter(
          Boolean
        );
        keyBtn.textContent = mods.length ? `${mods.join('+')}+…` : t('kb.pressKey');
        return;
      }
      if (isTypingKey(acc)) {
        setHint(row, t('kb.typingKey', { key: acc }));
        keyBtn.textContent = t('kb.pressKey');
        return;
      }
      stop();
      assign(label, acc);
    };
    cancelRecording = () => {
      stop();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onOutside, true);
  };

  // ---------------------------------------------------------------- rendering
  const render = () => {
    if (!listEl) return;
    const query = (searchEl?.value ?? '').trim().toLowerCase();
    const onlyCustom = Boolean(onlyCustomEl?.checked);
    const conflicts = findShortcutConflicts(catalog, draft);
    const conflictLabels = new Set(conflicts.flatMap((c) => c.labels));

    if (conflictsEl) {
      conflictsEl.hidden = conflicts.length === 0;
      conflictsEl.innerHTML = '';
      if (conflicts.length > 0) {
        const title = document.createElement('div');
        title.textContent = t('kb.conflicts');
        conflictsEl.appendChild(title);
        for (const c of conflicts) {
          const line = document.createElement('div');
          line.textContent = `${c.acc}: ${c.labels.map(displayName).join(', ')}`;
          conflictsEl.appendChild(line);
        }
      }
    }

    listEl.innerHTML = '';
    let lastGroup = '';
    let shown = 0;
    for (const entry of catalog) {
      const acc = currentAcc(entry);
      const custom = isCustom(entry);
      if (onlyCustom && !custom) continue;
      if (
        query &&
        !entry.path.toLowerCase().includes(query) &&
        !entry.label.toLowerCase().includes(query) &&
        !(entry.display ?? '').toLowerCase().includes(query) &&
        !normalizeAccelerator(acc).toLowerCase().includes(query.replace(/\s+/g, ''))
      ) {
        continue;
      }
      const segments = entry.path.split(' › ');
      const group = segments[0] ?? '';
      if (group !== lastGroup) {
        const g = document.createElement('div');
        g.className = 'kb-group';
        g.textContent = group;
        listEl.appendChild(g);
        lastGroup = group;
      }

      const row = document.createElement('div');
      row.className = `kb-row${custom ? ' is-custom' : ''}${conflictLabels.has(entry.label) ? ' is-conflict' : ''}`;
      row.setAttribute('role', 'listitem');

      const nameWrap = document.createElement('div');
      nameWrap.className = 'kb-name';
      nameWrap.textContent = entry.display ?? entry.label;
      if (segments.length > 2) {
        const sub = document.createElement('span');
        sub.className = 'kb-sub';
        sub.textContent = segments.slice(1, -1).join(' › ');
        nameWrap.appendChild(sub);
      }
      const hint = document.createElement('div');
      hint.className = 'kb-hint';
      const nameCol = document.createElement('div');
      nameCol.style.flex = '1';
      nameCol.style.minWidth = '0';
      nameCol.append(nameWrap, hint);

      const keyBtn = document.createElement('button');
      keyBtn.type = 'button';
      keyBtn.className = `kb-key${acc ? '' : ' is-empty'}`;
      keyBtn.textContent = acc ? normalizeAccelerator(acc) : t('kb.none');
      keyBtn.title = entry.defaultAcc
        ? t('kb.defaultTip', { acc: normalizeAccelerator(entry.defaultAcc) })
        : t('kb.noDefaultTip');
      keyBtn.addEventListener('click', () => startRecording(entry.label, keyBtn, row));

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'kb-icon-btn';
      resetBtn.textContent = '↺';
      resetBtn.title = entry.defaultAcc
        ? t('kb.resetTip', { acc: normalizeAccelerator(entry.defaultAcc) })
        : t('kb.resetTipNone');
      resetBtn.disabled = !custom;
      resetBtn.addEventListener('click', () => reset(entry.label));

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'kb-icon-btn';
      clearBtn.textContent = '✕';
      clearBtn.title = t('kb.clearTip');
      clearBtn.disabled = !acc;
      clearBtn.addEventListener('click', () => clear(entry.label));

      row.append(nameCol, keyBtn, resetBtn, clearBtn);
      listEl.appendChild(row);
      shown++;
    }
    if (shown === 0) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.style.padding = '12px';
      empty.textContent = catalog.length === 0 ? t('kb.desktopOnly') : t('kb.noMatch');
      listEl.appendChild(empty);
    }
  };

  searchEl?.addEventListener('input', render);
  onlyCustomEl?.addEventListener('change', render);
  document.getElementById('kb-reset-all')?.addEventListener('click', () => {
    if (Object.keys(draft).length === 0) return;
    if (!window.confirm(t('kb.confirmResetAll'))) return;
    draft = {};
    syncJson();
    render();
  });
  jsonEl?.addEventListener('input', () => {
    try {
      const parsed = JSON.parse(jsonEl.value || '{}') as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        draft = Object.fromEntries(
          Object.entries(parsed as Record<string, unknown>).filter(
            (kv): kv is [string, string] => typeof kv[1] === 'string'
          )
        );
        render();
      }
    } catch {
      // Keep editing until the JSON is valid
    }
  });

  return {
    refresh,
    load: async (keyBinding) => {
      cancelRecording?.();
      await refresh();
      draft = { ...keyBinding };
      if (searchEl) searchEl.value = '';
      syncJson();
      render();
    }
  };
}
