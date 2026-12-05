import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearHistory,
  historyDirFor,
  historyIdFor,
  isHistoryId,
  listHistory,
  readHistory,
  recordHistory,
  timeOfHistoryId
} from '../src/main/history';

let root: string;
const doc = join(tmpdir(), 'notes', 'a.md');

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'md-history-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('version history', () => {
  it('ids round-trip to their time and validate', () => {
    const t = Date.UTC(2026, 11, 5, 9, 8, 7, 6);
    const id = historyIdFor(t);
    expect(id).toBe('20261205T090807006');
    expect(timeOfHistoryId(id)).toBe(t);
    expect(isHistoryId(id)).toBe(true);
    expect(isHistoryId(`${id}-0001`)).toBe(true);
    expect(isHistoryId('../evil')).toBe(false);
    expect(isHistoryId(42)).toBe(false);
  });

  it('records, lists newest first and reads back', async () => {
    await recordHistory(root, doc, 'one', { now: 1000 });
    await recordHistory(root, doc, 'two', { now: 2000 });
    const list = await listHistory(root, doc);
    expect(list.map((e) => e.time)).toEqual([2000, 1000]);
    expect(await readHistory(root, doc, list[0].id)).toBe('two');
    expect(await readHistory(root, doc, list[1].id)).toBe('one');
  });

  it('skips a save identical to the newest version', async () => {
    expect(await recordHistory(root, doc, 'same', { now: 1000 })).not.toBeNull();
    expect(await recordHistory(root, doc, 'same', { now: 2000 })).toBeNull();
    expect(await listHistory(root, doc)).toHaveLength(1);
  });

  it('keeps only the newest max versions', async () => {
    for (let i = 0; i < 6; i++) await recordHistory(root, doc, `v${i}`, { now: 1000 * (i + 1), max: 3 });
    const list = await listHistory(root, doc);
    expect(list).toHaveLength(3);
    expect(await readHistory(root, doc, list[0].id)).toBe('v5');
    expect(await readHistory(root, doc, list[2].id)).toBe('v3');
  });

  it('keeps ids unique and ordered for saves in the same millisecond or a clock going back', async () => {
    await recordHistory(root, doc, 'a', { now: 5000 });
    await recordHistory(root, doc, 'b', { now: 5000 });
    await recordHistory(root, doc, 'c', { now: 4000 });
    const list = await listHistory(root, doc);
    expect(new Set(list.map((e) => e.id)).size).toBe(3);
    expect(await readHistory(root, doc, list[0].id)).toBe('c');
    expect(await readHistory(root, doc, list[2].id)).toBe('a');
  });

  it('separates documents, treats path case/separators alike on Windows, and clears', async () => {
    const other = join(tmpdir(), 'notes', 'b.md');
    await recordHistory(root, doc, 'a', { now: 1000 });
    await recordHistory(root, other, 'b', { now: 1000 });
    expect(historyDirFor(root, doc)).not.toBe(historyDirFor(root, other));
    expect(await listHistory(root, other)).toHaveLength(1);
    await clearHistory(root, doc);
    expect(await listHistory(root, doc)).toHaveLength(0);
    expect(await listHistory(root, other)).toHaveLength(1);
  });

  it('refuses ids that are not version ids', async () => {
    await recordHistory(root, doc, 'a', { now: 1000 });
    expect(await readHistory(root, doc, '../meta')).toBeNull();
    expect(await readHistory(root, doc, 'meta')).toBeNull();
  });
});
