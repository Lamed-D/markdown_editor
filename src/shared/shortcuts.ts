/**
 * @fileoverview Keyboard shortcut helpers shared by the main process (menu accelerators) and the
 * renderer (shortcut editor UI, key capture). Accelerators use Electron syntax ("Ctrl+Shift+K").
 * User overrides live in `conf.user.json` → `keyBinding` as `{ "<menu label>": "<accelerator>" }`;
 * an empty string removes the shortcut (scheme keyed by menu label).
 */

/** One customizable menu command, as reported by the main process. */
export interface ShortcutEntry {
  /** Stable command id (the Korean menu label); the key used in `keyBinding`. */
  label: string;
  /** Label shown in the UI (translated); falls back to `label`. */
  display?: string;
  /** Menu path for display in the current UI language, e.g. "파일 › 저장" / "File › Save". */
  path: string;
  /** Built-in accelerator ('' when the command has none). */
  defaultAcc: string;
  /** Accelerator currently in effect ('' when none). */
  acc: string;
}

export interface ParsedAccelerator {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  /** Canonical key name, e.g. "K", "1", "F5", "/", "Enter". */
  key: string;
}

const MODIFIER_ALIASES: Record<string, keyof Omit<ParsedAccelerator, 'key'>> = {
  ctrl: 'ctrl',
  control: 'ctrl',
  cmdorctrl: 'ctrl',
  commandorcontrol: 'ctrl',
  alt: 'alt',
  option: 'alt',
  altgr: 'alt',
  shift: 'shift',
  super: 'meta',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta'
};

const KEY_ALIASES: Record<string, string> = {
  plus: '=',
  '+': '=',
  return: 'Enter',
  enter: 'Enter',
  esc: 'Escape',
  escape: 'Escape',
  space: 'Space',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  ins: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right'
};

/** Physical key (`KeyboardEvent.code`) → canonical accelerator key; layout independent. */
const CODE_TO_KEY: Record<string, string> = {
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  IntlBackslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Enter: 'Enter',
  NumpadEnter: 'Enter',
  Space: 'Space',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Escape: 'Escape',
  NumpadAdd: '=',
  NumpadSubtract: '-'
};

function canonicalKey(raw: string): string | null {
  const k = raw.trim();
  if (!k) return null;
  const lower = k.toLowerCase();
  if (KEY_ALIASES[lower]) return KEY_ALIASES[lower];
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(k)) return k.toUpperCase();
  if (/^[a-z0-9]$/i.test(k)) return k.toUpperCase();
  if (/^[-=[\]\\;'`,./]$/.test(k)) return k;
  return null;
}

/** Parses an Electron-style accelerator. Returns null when it is not a valid single chord. */
export function parseAccelerator(acc: string): ParsedAccelerator | null {
  if (!acc || typeof acc !== 'string') return null;
  // Allow a literal "+" key written as "Ctrl++"
  const parts = acc
    .trim()
    .replace(/\+\+$/, '+Plus')
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const out: ParsedAccelerator = { ctrl: false, alt: false, shift: false, meta: false, key: '' };
  for (let i = 0; i < parts.length; i++) {
    const mod = MODIFIER_ALIASES[parts[i].toLowerCase()];
    const isLast = i === parts.length - 1;
    if (mod && !isLast) {
      out[mod] = true;
      continue;
    }
    if (!isLast) return null;
    const key = canonicalKey(parts[i]);
    if (!key) return null;
    out.key = key;
  }
  return out.key ? out : null;
}

/** Canonical display/compare form, e.g. "cmdorctrl+shift+k" → "Ctrl+Shift+K". '' when invalid. */
export function normalizeAccelerator(acc: string | null | undefined): string {
  const p = acc ? parseAccelerator(acc) : null;
  if (!p) return '';
  const mods = [p.ctrl && 'Ctrl', p.alt && 'Alt', p.shift && 'Shift', p.meta && 'Super'].filter(Boolean);
  return [...mods, p.key].join('+');
}

export function isValidAccelerator(acc: string): boolean {
  return parseAccelerator(acc) !== null;
}

type KeyEventLike = Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'key' | 'code'>;

/** Key name for a keyboard event, using the physical key so Korean IME / layouts don't matter. */
export function keyFromEvent(e: KeyEventLike): string | null {
  const code = e.code ?? '';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return code.slice(6);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  if (CODE_TO_KEY[code]) return CODE_TO_KEY[code];
  return canonicalKey(e.key ?? '');
}

const MODIFIER_KEYS = new Set([
  'Control',
  'Shift',
  'Alt',
  'Meta',
  'AltGraph',
  'OS',
  'Process',
  'HangulMode',
  'HanjaMode'
]);

/** Builds a canonical accelerator from a key event; null for bare modifier presses. */
export function acceleratorFromEvent(e: KeyEventLike): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const key = keyFromEvent(e);
  if (!key) return null;
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
  return [...mods, key].join('+');
}

/** True when the accelerator would intercept normal typing (no Ctrl/Alt/Super and not a function key). */
export function isTypingKey(acc: string): boolean {
  const p = parseAccelerator(acc);
  if (!p) return false;
  if (p.ctrl || p.alt || p.meta) return false;
  return !/^F\d+$/.test(p.key) && !['Escape', 'Insert', 'PageUp', 'PageDown'].includes(p.key);
}

export function eventMatchesAccelerator(e: KeyEventLike, acc: string): boolean {
  const fromEvent = acceleratorFromEvent(e);
  return Boolean(fromEvent) && fromEvent === normalizeAccelerator(acc);
}

/** Effective accelerator for a label given user overrides ('' = explicitly removed). */
export function effectiveAccelerator(
  label: string,
  defaultAcc: string,
  keyBinding: Readonly<Record<string, string>>
): string {
  if (Object.prototype.hasOwnProperty.call(keyBinding, label)) {
    const custom = String(keyBinding[label] ?? '').trim();
    return custom && isValidAccelerator(custom) ? custom : custom ? defaultAcc : '';
  }
  return defaultAcc;
}

/** Groups of labels that share the same effective accelerator (only groups of 2+). */
export function findShortcutConflicts(
  entries: ReadonlyArray<Pick<ShortcutEntry, 'label' | 'defaultAcc'>>,
  keyBinding: Readonly<Record<string, string>>
): Array<{ acc: string; labels: string[] }> {
  const byAcc = new Map<string, string[]>();
  for (const e of entries) {
    const acc = normalizeAccelerator(effectiveAccelerator(e.label, e.defaultAcc, keyBinding));
    if (!acc) continue;
    const list = byAcc.get(acc) ?? [];
    if (!list.includes(e.label)) list.push(e.label);
    byAcc.set(acc, list);
  }
  return [...byAcc.entries()].filter(([, labels]) => labels.length > 1).map(([acc, labels]) => ({ acc, labels }));
}

/**
 * Keys the renderer must stop handling itself so the native menu decides:
 * - `menuOwned`: accelerators the user assigned (the menu runs them; the editor must not steal them)
 * - `released`: built-in defaults the user moved/removed (they should do nothing any more)
 */
export function computeKeyOverrides(entries: readonly ShortcutEntry[]): {
  menuOwned: Set<string>;
  released: Set<string>;
} {
  const allActive = new Set(entries.map((e) => normalizeAccelerator(e.acc)).filter(Boolean));
  const menuOwned = new Set<string>();
  const released = new Set<string>();
  for (const e of entries) {
    const def = normalizeAccelerator(e.defaultAcc);
    const cur = normalizeAccelerator(e.acc);
    if (def === cur) continue;
    if (cur) menuOwned.add(cur);
    if (def && !allActive.has(def)) released.add(def);
  }
  return { menuOwned, released };
}
