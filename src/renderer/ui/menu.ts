/**
 * @fileoverview Lightweight HTML context-menu component: items with shortcut hints and check
 * marks, separators, nested submenus, and rows/grids of icon buttons. Handles viewport
 * clamping, keyboard navigation (↑↓←→ Enter Esc) and closing on outside click / blur / scroll.
 * Mouse-down inside the menu is prevented so the editor keeps its focus and selection.
 */

import { iconSvg, type IconName } from './icons';

export interface MenuItemEntry {
  type: 'item';
  label: string;
  run: () => void | Promise<void>;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
}

export interface MenuSubmenuEntry {
  type: 'submenu';
  label: string;
  items: MenuEntry[];
  disabled?: boolean;
}

export interface MenuIconButton {
  icon: IconName;
  label: string;
  run: () => void | Promise<void>;
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
}

export interface MenuIconRowEntry {
  type: 'icons';
  buttons: MenuIconButton[];
  /** Buttons per row (defaults to the number of buttons). */
  columns?: number;
}

export interface MenuSeparatorEntry {
  type: 'separator';
}

export type MenuEntry = MenuItemEntry | MenuSubmenuEntry | MenuIconRowEntry | MenuSeparatorEntry;

export const sep = (): MenuSeparatorEntry => ({ type: 'separator' });
export const item = (label: string, run: MenuItemEntry['run'], opts: Partial<MenuItemEntry> = {}): MenuItemEntry => ({
  type: 'item',
  label,
  run,
  ...opts
});
export const submenu = (label: string, items: MenuEntry[], opts: Partial<MenuSubmenuEntry> = {}): MenuSubmenuEntry => ({
  type: 'submenu',
  label,
  items,
  ...opts
});
export const icons = (buttons: MenuIconButton[], columns?: number): MenuIconRowEntry => ({
  type: 'icons',
  buttons,
  columns
});

/** Drops leading, trailing and repeated separators, empty icon rows and empty submenus. */
export function normalizeEntries(entries: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const e of entries) {
    if (e.type === 'icons' && e.buttons.length === 0) continue;
    if (e.type === 'submenu') {
      const items = normalizeEntries(e.items);
      if (items.length === 0) continue;
      out.push({ ...e, items });
      continue;
    }
    if (e.type === 'separator' && (out.length === 0 || out[out.length - 1].type === 'separator')) continue;
    out.push(e);
  }
  while (out.length > 0 && out[out.length - 1].type === 'separator') out.pop();
  return out;
}

interface OpenLevel {
  el: HTMLElement;
  /** Focusable rows/buttons in DOM order. */
  focusables: HTMLElement[];
  index: number;
  parentRow: HTMLElement | null;
}

let levels: OpenLevel[] = [];
let detachGlobal: (() => void) | null = null;
let submenuTimer: number | null = null;

export function isMenuOpen(): boolean {
  return levels.length > 0;
}

export function closeMenu(): void {
  if (submenuTimer !== null) window.clearTimeout(submenuTimer);
  submenuTimer = null;
  for (const lvl of levels) lvl.el.remove();
  levels = [];
  detachGlobal?.();
  detachGlobal = null;
}

function closeLevelsAbove(depth: number): void {
  while (levels.length > depth + 1) {
    const lvl = levels.pop();
    lvl?.el.remove();
    lvl?.parentRow?.classList.remove('is-open');
  }
}

function runAndClose(run: () => void | Promise<void>): void {
  closeMenu();
  void Promise.resolve()
    .then(run)
    .catch((err) => console.error('[context-menu]', err));
}

function setFocus(depth: number, index: number): void {
  const lvl = levels[depth];
  if (!lvl || lvl.focusables.length === 0) return;
  const n = lvl.focusables.length;
  lvl.index = ((index % n) + n) % n;
  lvl.focusables.forEach((el, i) => el.classList.toggle('is-focused', i === lvl.index));
  lvl.focusables[lvl.index].scrollIntoView?.({ block: 'nearest' });
}

function placeMenu(el: HTMLElement, x: number, y: number, anchor?: DOMRect): void {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rect = el.getBoundingClientRect();
  let left = x;
  let top = y;
  if (anchor) {
    left = anchor.right - 2;
    top = anchor.top - 6;
    if (left + rect.width > vw - 4) left = Math.max(4, anchor.left - rect.width + 2);
  } else if (left + rect.width > vw - 4) {
    left = Math.max(4, x - rect.width);
  }
  if (top + rect.height > vh - 4) top = Math.max(4, vh - rect.height - 4);
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

function buildLevel(entries: MenuEntry[], depth: number): OpenLevel {
  const el = document.createElement('div');
  el.className = 'ctx-menu';
  el.setAttribute('role', 'menu');
  el.addEventListener('mousedown', (e) => e.preventDefault());
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  const level: OpenLevel = { el, focusables: [], index: -1, parentRow: null };

  for (const entry of normalizeEntries(entries)) {
    if (entry.type === 'separator') {
      const hr = document.createElement('div');
      hr.className = 'ctx-sep';
      hr.setAttribute('role', 'separator');
      el.appendChild(hr);
      continue;
    }

    if (entry.type === 'icons') {
      const grid = document.createElement('div');
      grid.className = 'ctx-icons';
      grid.style.gridTemplateColumns = `repeat(${entry.columns ?? entry.buttons.length}, 1fr)`;
      for (const b of entry.buttons) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ctx-icon-btn${b.active ? ' is-active' : ''}`;
        btn.innerHTML = iconSvg(b.icon, 17);
        btn.setAttribute('aria-label', b.label);
        btn.dataset.tip = b.label;
        if (b.shortcut) btn.dataset.tipShortcut = b.shortcut;
        btn.disabled = Boolean(b.disabled);
        if (!b.disabled) {
          btn.addEventListener('click', () => runAndClose(b.run));
          level.focusables.push(btn);
        }
        btn.addEventListener('mouseenter', () => closeLevelsAbove(depth));
        grid.appendChild(btn);
      }
      el.appendChild(grid);
      continue;
    }

    const row = document.createElement('div');
    row.className = 'ctx-item';
    row.setAttribute('role', 'menuitem');
    const check = document.createElement('span');
    check.className = 'ctx-check';
    if (entry.type === 'item' && entry.checked) check.innerHTML = iconSvg('check', 14);
    const label = document.createElement('span');
    label.className = 'ctx-label';
    label.textContent = entry.label;
    const right = document.createElement('span');
    right.className = 'ctx-right';
    row.append(check, label, right);

    if (entry.disabled) row.classList.add('is-disabled');

    if (entry.type === 'item') {
      if (entry.danger) row.classList.add('is-danger');
      if (entry.shortcut) right.textContent = entry.shortcut;
      if (!entry.disabled) {
        row.addEventListener('click', () => runAndClose(entry.run));
        level.focusables.push(row);
      }
      row.addEventListener('mouseenter', () => {
        closeLevelsAbove(depth);
        const i = level.focusables.indexOf(row);
        if (i >= 0) setFocus(depth, i);
      });
    } else {
      row.classList.add('has-submenu');
      right.innerHTML = iconSvg('caretRight', 14);
      const open = () => openSubmenu(entry.items, depth, row);
      if (!entry.disabled) {
        level.focusables.push(row);
        row.addEventListener('click', open);
        row.addEventListener('mouseenter', () => {
          const i = level.focusables.indexOf(row);
          if (i >= 0) setFocus(depth, i);
          if (submenuTimer !== null) window.clearTimeout(submenuTimer);
          submenuTimer = window.setTimeout(open, 120);
        });
        (row as HTMLElement & { _openSubmenu?: () => void })._openSubmenu = open;
      }
    }
    el.appendChild(row);
  }
  return level;
}

function openSubmenu(entries: MenuEntry[], parentDepth: number, row: HTMLElement): void {
  if (submenuTimer !== null) window.clearTimeout(submenuTimer);
  submenuTimer = null;
  if (levels[parentDepth + 1]?.parentRow === row) return;
  closeLevelsAbove(parentDepth);
  const level = buildLevel(entries, parentDepth + 1);
  level.parentRow = row;
  row.classList.add('is-open');
  document.body.appendChild(level.el);
  placeMenu(level.el, 0, 0, row.getBoundingClientRect());
  levels.push(level);
}

function onKeyDown(e: KeyboardEvent): void {
  if (levels.length === 0) return;
  const depth = levels.length - 1;
  const lvl = levels[depth];
  const current = lvl.focusables[lvl.index] as (HTMLElement & { _openSubmenu?: () => void }) | undefined;
  switch (e.key) {
    case 'Escape':
      e.preventDefault();
      if (depth > 0) closeLevelsAbove(depth - 1);
      else closeMenu();
      break;
    case 'ArrowDown':
      e.preventDefault();
      setFocus(depth, lvl.index + 1);
      break;
    case 'ArrowUp':
      e.preventDefault();
      setFocus(depth, lvl.index < 0 ? -1 : lvl.index - 1);
      break;
    case 'ArrowRight':
      if (current?._openSubmenu) {
        e.preventDefault();
        current._openSubmenu();
        setFocus(depth + 1, 0);
      } else if (current?.classList.contains('ctx-icon-btn')) {
        e.preventDefault();
        setFocus(depth, lvl.index + 1);
      }
      break;
    case 'ArrowLeft':
      if (current?.classList.contains('ctx-icon-btn')) {
        e.preventDefault();
        setFocus(depth, lvl.index - 1);
      } else if (depth > 0) {
        e.preventDefault();
        closeLevelsAbove(depth - 1);
      }
      break;
    case 'Enter':
    case ' ':
      if (current) {
        e.preventDefault();
        current.click();
      }
      break;
    default:
      return;
  }
  e.stopPropagation();
}

/** Opens a context menu at viewport coordinates (x, y), replacing any open menu. */
export function openMenu(entries: MenuEntry[], x: number, y: number): HTMLElement | null {
  closeMenu();
  const normalized = normalizeEntries(entries);
  if (normalized.length === 0) return null;
  const level = buildLevel(normalized, 0);
  document.body.appendChild(level.el);
  placeMenu(level.el, x, y);
  levels.push(level);

  const onDown = (e: MouseEvent) => {
    if (!levels.some((l) => l.el.contains(e.target as Node))) closeMenu();
  };
  const onWheel = (e: Event) => {
    if (!levels.some((l) => l.el.contains(e.target as Node))) closeMenu();
  };
  const onBlur = () => closeMenu();
  document.addEventListener('mousedown', onDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('wheel', onWheel, { capture: true, passive: true });
  window.addEventListener('blur', onBlur);
  window.addEventListener('resize', onBlur);
  detachGlobal = () => {
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('wheel', onWheel, true);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('resize', onBlur);
  };
  return level.el;
}
