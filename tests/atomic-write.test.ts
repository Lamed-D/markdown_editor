/**
 * @fileoverview Atomic save: the target is replaced in one step and no temporary file is left behind.
 */

import { mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hashBytes, writeFileAtomic } from '../src/main/fsSafe';

let dir = '';

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'md-atomic-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('writeFileAtomic', () => {
  it('creates a new file', async () => {
    const file = join(dir, 'new.md');
    await writeFileAtomic(file, 'hello');
    expect(await readFile(file, 'utf8')).toBe('hello');
    expect(await readdir(dir)).toEqual(['new.md']);
  });

  it('replaces an existing file and leaves no temporary file', async () => {
    const file = join(dir, 'doc.md');
    await writeFile(file, 'old content that is longer than the new one');
    await writeFileAtomic(file, 'new');
    expect(await readFile(file, 'utf8')).toBe('new');
    expect(await readdir(dir)).toEqual(['doc.md']);
  });

  it('writes raw bytes unchanged', async () => {
    const file = join(dir, 'bytes.bin');
    const bytes = Uint8Array.from([0xff, 0xfe, 0x41, 0x00, 0x00, 0xd5]);
    await writeFileAtomic(file, bytes);
    expect(Array.from(await readFile(file))).toEqual(Array.from(bytes));
  });

  it('survives many saves in a row', async () => {
    const file = join(dir, 'busy.md');
    for (let i = 0; i < 25; i++) await writeFileAtomic(file, `rev ${i}`);
    expect(await readFile(file, 'utf8')).toBe('rev 24');
    expect(await readdir(dir)).toEqual(['busy.md']);
  });

  it('fails when the folder does not exist', async () => {
    await expect(writeFileAtomic(join(dir, 'missing', 'a.md'), 'x')).rejects.toThrow();
  });
});

describe('hashBytes', () => {
  it('is stable for equal content and differs otherwise', () => {
    expect(hashBytes('abc')).toBe(hashBytes(new TextEncoder().encode('abc')));
    expect(hashBytes('abc')).not.toBe(hashBytes('abd'));
  });
});
