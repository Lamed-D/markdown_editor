import { describe, expect, it } from 'vitest';
import {
  acceleratorFromEvent,
  computeKeyOverrides,
  effectiveAccelerator,
  findShortcutConflicts,
  isTypingKey,
  isValidAccelerator,
  normalizeAccelerator,
  type ShortcutEntry
} from '../src/shared/shortcuts';

const ev = (init: Partial<KeyboardEvent> & { code: string; key: string }) =>
  ({ ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...init }) as KeyboardEvent;

describe('accelerator parsing', () => {
  it('normalizes Electron accelerator spellings', () => {
    expect(normalizeAccelerator('CmdOrCtrl+Shift+k')).toBe('Ctrl+Shift+K');
    expect(normalizeAccelerator('CommandOrControl+=')).toBe('Ctrl+=');
    expect(normalizeAccelerator('Ctrl+Plus')).toBe('Ctrl+=');
    expect(normalizeAccelerator('Alt+Shift+5')).toBe('Alt+Shift+5');
    expect(normalizeAccelerator('f8')).toBe('F8');
    expect(normalizeAccelerator('Shift+F12')).toBe('Shift+F12');
    expect(normalizeAccelerator('CmdOrCtrl+\\')).toBe('Ctrl+\\');
  });

  it('rejects invalid accelerators', () => {
    expect(isValidAccelerator('Ctrl+')).toBe(false);
    expect(isValidAccelerator('Ctrl+Shift')).toBe(false);
    expect(isValidAccelerator('Ctrl+Foo')).toBe(false);
    expect(isValidAccelerator('')).toBe(false);
    expect(isValidAccelerator('Ctrl+Alt+T')).toBe(true);
  });

  it('builds accelerators from physical keys (independent of Korean IME)', () => {
    // With the Korean layout active, e.key is "ㅠ" for the B key; e.code stays "KeyB"
    expect(acceleratorFromEvent(ev({ ctrlKey: true, code: 'KeyB', key: 'ㅠ' }))).toBe('Ctrl+B');
    expect(acceleratorFromEvent(ev({ ctrlKey: true, shiftKey: true, code: 'Digit1', key: '!' }))).toBe('Ctrl+Shift+1');
    expect(acceleratorFromEvent(ev({ code: 'F9', key: 'F9' }))).toBe('F9');
    expect(acceleratorFromEvent(ev({ ctrlKey: true, code: 'Slash', key: '/' }))).toBe('Ctrl+/');
    expect(acceleratorFromEvent(ev({ ctrlKey: true, code: 'ControlLeft', key: 'Control' }))).toBeNull();
  });

  it('flags keys that would break typing', () => {
    expect(isTypingKey('K')).toBe(true);
    expect(isTypingKey('Shift+K')).toBe(true);
    expect(isTypingKey('F5')).toBe(false);
    expect(isTypingKey('Ctrl+K')).toBe(false);
  });
});

describe('overrides and conflicts', () => {
  const entries: ShortcutEntry[] = [
    { label: '굵게', path: '서식 › 굵게', defaultAcc: 'CmdOrCtrl+B', acc: 'CmdOrCtrl+B' },
    { label: '기울임', path: '서식 › 기울임', defaultAcc: 'CmdOrCtrl+I', acc: 'CmdOrCtrl+I' },
    { label: '항상 위에', path: '보기 › 항상 위에', defaultAcc: '', acc: '' }
  ];

  it('resolves user overrides, including explicit removal', () => {
    expect(effectiveAccelerator('굵게', 'CmdOrCtrl+B', {})).toBe('CmdOrCtrl+B');
    expect(effectiveAccelerator('굵게', 'CmdOrCtrl+B', { 굵게: 'Ctrl+Shift+B' })).toBe('Ctrl+Shift+B');
    expect(effectiveAccelerator('굵게', 'CmdOrCtrl+B', { 굵게: '' })).toBe('');
    expect(effectiveAccelerator('굵게', 'CmdOrCtrl+B', { 굵게: 'nonsense+' })).toBe('CmdOrCtrl+B');
  });

  it('detects two commands sharing a key', () => {
    expect(findShortcutConflicts(entries, {})).toEqual([]);
    expect(findShortcutConflicts(entries, { '항상 위에': 'Ctrl+B' })).toEqual([
      { acc: 'Ctrl+B', labels: ['굵게', '항상 위에'] }
    ]);
  });

  it('computes keys the editor must hand to the menu or ignore', () => {
    const swapped: ShortcutEntry[] = [
      { ...entries[0], acc: 'Ctrl+I' },
      { ...entries[1], acc: 'Ctrl+B' },
      { ...entries[2], acc: 'Ctrl+Shift+B' }
    ];
    const o = computeKeyOverrides(swapped);
    expect([...o.menuOwned].sort()).toEqual(['Ctrl+B', 'Ctrl+I', 'Ctrl+Shift+B']);
    expect([...o.released]).toEqual([]);

    const removed = computeKeyOverrides([{ ...entries[0], acc: '' }, entries[1]]);
    expect([...removed.released]).toEqual(['Ctrl+B']);
  });
});
