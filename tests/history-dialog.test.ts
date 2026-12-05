/**
 * @fileoverview The version history dialog lists versions, previews the diff against the current
 * text and hands back the chosen version's text on restore.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { showHistoryDialog } from '../src/renderer/historyDialog';

const tick = () => new Promise((r) => setTimeout(r, 0));
const versions = { v2: 'a\nB\nc', v1: 'a\nb' };
const deps = (current = 'a\nB\nc') => ({
  list: async () => [
    { id: 'v2', time: 2000, size: 5 },
    { id: 'v1', time: 1000, size: 3 }
  ],
  read: async (id: string) => versions[id as keyof typeof versions] ?? null,
  current: () => current
});

afterEach(() => document.body.replaceChildren());

describe('history dialog', () => {
  it('selects the newest version first and disables restore when it equals the current text', async () => {
    void showHistoryDialog(deps());
    await tick();
    await tick();
    const items = document.querySelectorAll('.history-item');
    expect(items).toHaveLength(2);
    expect(items[0].getAttribute('aria-selected')).toBe('true');
    const restore = document.querySelector<HTMLButtonElement>('.settings-primary-btn')!;
    expect(restore.disabled).toBe(true);
  });

  it('previews the diff and restores an older version', async () => {
    const result = showHistoryDialog(deps());
    await tick();
    await tick();
    (document.querySelectorAll('.history-item')[1] as HTMLElement).click();
    await tick();
    expect(document.querySelectorAll('.history-diff-line.is-del')).toHaveLength(1);
    expect(document.querySelectorAll('.history-diff-line.is-add')).toHaveLength(2);
    const restore = document.querySelector<HTMLButtonElement>('.settings-primary-btn')!;
    expect(restore.disabled).toBe(false);
    restore.click();
    expect(await result).toBe('a\nb');
    expect(document.querySelector('.history-dialog')).toBeNull();
  });

  it('shows an empty message and closes with Escape', async () => {
    const result = showHistoryDialog({ list: async () => [], read: async () => null, current: () => '' });
    await tick();
    expect(document.querySelector('.history-empty')).not.toBeNull();
    document
      .querySelector('.history-dialog')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await result).toBeNull();
  });
});
