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
    keyBtn.textContent = '키를 누르세요…';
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
        const mods = [ev.ctrlKey && 'Ctrl', ev.altKey && 'Alt', ev.shiftKey && 'Shift', ev.metaKey && 'Super'].filter(Boolean);
        keyBtn.textContent = mods.length ? `${mods.join('+')}+…` : '키를 누르세요…';
        return;
      }
      if (isTypingKey(acc)) {
        setHint(row, `"${acc}"는 글자 입력에 쓰이는 키입니다. Ctrl, Alt 또는 F1~F12와 함께 눌러 주세요.`);
        keyBtn.textContent = '키를 누르세요…';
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
        title.textContent = '⚠ 같은 단축키가 여러 메뉴에 지정되어 있습니다. 하나만 동작하니 바꿔 주세요.';
        conflictsEl.appendChild(title);
        for (const c of conflicts) {
          const line = document.createElement('div');
          line.textContent = `${c.acc}: ${c.labels.join(', ')}`;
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
      nameWrap.textContent = entry.label;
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
      keyBtn.textContent = acc ? normalizeAccelerator(acc) : '없음';
      keyBtn.title = entry.defaultAcc ? `기본값: ${normalizeAccelerator(entry.defaultAcc)}` : '기본 단축키 없음';
      keyBtn.addEventListener('click', () => startRecording(entry.label, keyBtn, row));

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'kb-icon-btn';
      resetBtn.textContent = '↺';
      resetBtn.title = entry.defaultAcc ? `기본값으로 (${normalizeAccelerator(entry.defaultAcc)})` : '기본값으로 (없음)';
      resetBtn.disabled = !custom;
      resetBtn.addEventListener('click', () => reset(entry.label));

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'kb-icon-btn';
      clearBtn.textContent = '✕';
      clearBtn.title = '단축키 없애기';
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
      empty.textContent = catalog.length === 0 ? '단축키 목록은 데스크톱 앱에서만 표시됩니다.' : '일치하는 항목이 없습니다.';
      listEl.appendChild(empty);
    }
  };

  searchEl?.addEventListener('input', render);
  onlyCustomEl?.addEventListener('change', render);
  document.getElementById('kb-reset-all')?.addEventListener('click', () => {
    if (Object.keys(draft).length === 0) return;
    if (!window.confirm('변경한 단축키를 모두 기본값으로 되돌릴까요? ([저장 및 적용]을 눌러야 반영됩니다)')) return;
    draft = {};
    syncJson();
    render();
  });
  jsonEl?.addEventListener('input', () => {
    try {
      const parsed = JSON.parse(jsonEl.value || '{}') as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        draft = Object.fromEntries(
          Object.entries(parsed as Record<string, unknown>).filter((kv): kv is [string, string] => typeof kv[1] === 'string')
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
