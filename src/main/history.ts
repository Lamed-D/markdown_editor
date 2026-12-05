/**
 * @fileoverview Version history: every save keeps a copy of the document under
 * `<root>/<hash of path>/`, so an earlier version can be browsed, compared and restored.
 *
 * - One folder per document (named by a hash of its normalized path), holding `meta.json`
 *   (the path, for display) and one `<id>.md` per version; ids are sortable timestamps.
 * - A save identical to the newest version adds nothing.
 * - Only the newest `max` versions are kept; older ones are deleted when a new one is added.
 */

import { mkdir, readdir, readFile, rm, stat } from 'fs/promises';
import { join } from 'path';
import { hashBytes, writeFileAtomic } from './fsSafe';
import { normalizeFsPath } from './pathPolicy';

export interface HistoryEntry {
  /** Version id: `YYYYMMDDTHHMMSSmmm` plus a counter, sortable as text. */
  id: string;
  /** Time the version was saved (ms since epoch). */
  time: number;
  size: number;
}

export const DEFAULT_HISTORY_MAX = 20;
const ID_RE = /^\d{8}T\d{9}(?:-\d{1,4})?$/;

export function isHistoryId(id: unknown): id is string {
  return typeof id === 'string' && ID_RE.test(id);
}

export function historyDirFor(root: string, filePath: string): string {
  return join(root, hashBytes(normalizeFsPath(filePath)).slice(0, 20));
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

export function historyIdFor(time: number): string {
  const d = new Date(time);
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1, 2)}${pad(d.getUTCDate(), 2)}T` +
    `${pad(d.getUTCHours(), 2)}${pad(d.getUTCMinutes(), 2)}${pad(d.getUTCSeconds(), 2)}${pad(d.getUTCMilliseconds(), 3)}`
  );
}

export function timeOfHistoryId(id: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})/.exec(id);
  if (!m) return 0;
  const [, y, mo, d, h, mi, s, ms] = m.map(Number);
  return Date.UTC(y, mo - 1, d, h, mi, s, ms);
}

async function versionIds(dir: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  return names
    .filter((n) => n.endsWith('.md') && isHistoryId(n.slice(0, -3)))
    .map((n) => n.slice(0, -3))
    .sort();
}

/** Newest first. */
export async function listHistory(root: string, filePath: string): Promise<HistoryEntry[]> {
  const dir = historyDirFor(root, filePath);
  const ids = await versionIds(dir);
  const out: HistoryEntry[] = [];
  for (const id of ids.reverse()) {
    try {
      const st = await stat(join(dir, `${id}.md`));
      out.push({ id, time: timeOfHistoryId(id), size: st.size });
    } catch {
      // Removed meanwhile
    }
  }
  return out;
}

export async function readHistory(root: string, filePath: string, id: string): Promise<string | null> {
  if (!isHistoryId(id)) return null;
  try {
    return await readFile(join(historyDirFor(root, filePath), `${id}.md`), 'utf8');
  } catch {
    return null;
  }
}

/**
 * Stores `content` as the newest version of `filePath`, unless it equals the newest one.
 * Returns the new id, or null when nothing was stored.
 */
export async function recordHistory(
  root: string,
  filePath: string,
  content: string,
  opts: { max?: number; now?: number } = {}
): Promise<string | null> {
  const max = Math.max(1, Math.floor(opts.max ?? DEFAULT_HISTORY_MAX));
  const dir = historyDirFor(root, filePath);
  const ids = await versionIds(dir);
  const newest = ids[ids.length - 1];
  if (newest) {
    try {
      if ((await readFile(join(dir, `${newest}.md`), 'utf8')) === content) return null;
    } catch {
      // Unreadable: store a fresh copy
    }
  }
  await mkdir(dir, { recursive: true });
  let id = historyIdFor(opts.now ?? Date.now());
  // Two saves in the same millisecond, or a clock that went back: keep ids unique and sorted
  if (newest && id <= newest) {
    const base = newest.replace(/-\d+$/, '');
    const n = Number(/-(\d+)$/.exec(newest)?.[1] ?? 0) + 1;
    id = `${base}-${pad(n, 4)}`;
  }
  await writeFileAtomic(join(dir, `${id}.md`), content);
  await writeFileAtomic(join(dir, 'meta.json'), JSON.stringify({ path: filePath }));
  const all = [...ids, id];
  for (const old of all.slice(0, Math.max(0, all.length - max))) {
    await rm(join(dir, `${old}.md`), { force: true });
  }
  return id;
}

/** Deletes every stored version of `filePath`. */
export async function clearHistory(root: string, filePath: string): Promise<void> {
  await rm(historyDirFor(root, filePath), { recursive: true, force: true });
}
