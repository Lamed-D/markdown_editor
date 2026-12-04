/**
 * @fileoverview Atomic save: the target is replaced in one step and no temporary file is left behind.
 */

import { mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashBytes, writeFileAtomic } from '../src/main/fsSafe';

// Pass-through by default; single tests make one call fail the way a full or locked disk would
vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>();
  return { ...actual, default: actual, open: vi.fn(actual.open), rename: vi.fn(actual.rename) };
});

const fsMock = await import('fs/promises');

function fsError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: simulated`), { code });
}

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

describe('writeFileAtomic when something fails', () => {
  afterEach(() => {
    vi.mocked(fsMock.open).mockClear();
    vi.mocked(fsMock.rename).mockClear();
  });

  /** Makes the next `open` return a real handle whose write fails with `code`. */
  function failNextWrite(code: string): void {
    vi.mocked(fsMock.open).mockImplementationOnce(async (...args: Parameters<typeof fsMock.open>) => {
      const actual = await vi.importActual<typeof import('fs/promises')>('fs/promises');
      const handle = await actual.open(...args);
      handle.writeFile = async () => {
        throw fsError(code);
      };
      return handle;
    });
  }

  it('keeps the old file when the disk is full while writing', async () => {
    const file = join(dir, 'doc.md');
    await writeFile(file, 'precious');
    failNextWrite('ENOSPC');
    await expect(writeFileAtomic(file, 'new content')).rejects.toMatchObject({ code: 'ENOSPC' });
    expect(await readFile(file, 'utf8')).toBe('precious');
    expect(await readdir(dir)).toEqual(['doc.md']);
  });

  it('keeps the old file on an I/O error while writing', async () => {
    const file = join(dir, 'doc.md');
    await writeFile(file, 'precious');
    failNextWrite('EIO');
    await expect(writeFileAtomic(file, 'new content')).rejects.toMatchObject({ code: 'EIO' });
    expect(await readFile(file, 'utf8')).toBe('precious');
    expect(await readdir(dir)).toEqual(['doc.md']);
  });

  it('keeps the old file when the rename fails for a reason other than permissions', async () => {
    const file = join(dir, 'doc.md');
    await writeFile(file, 'precious');
    vi.mocked(fsMock.rename).mockRejectedValueOnce(fsError('EIO'));
    await expect(writeFileAtomic(file, 'new content')).rejects.toMatchObject({ code: 'EIO' });
    expect(await readFile(file, 'utf8')).toBe('precious');
    expect(await readdir(dir)).toEqual(['doc.md']);
  });

  it('writes in place when the folder does not allow creating the temporary file', async () => {
    const file = join(dir, 'doc.md');
    await writeFile(file, 'old');
    vi.mocked(fsMock.open).mockRejectedValueOnce(fsError('EACCES'));
    await writeFileAtomic(file, 'new');
    expect(await readFile(file, 'utf8')).toBe('new');
    expect(await readdir(dir)).toEqual(['doc.md']);
  });

  it('writes in place when the target cannot be replaced by a rename', async () => {
    const file = join(dir, 'doc.md');
    await writeFile(file, 'old');
    vi.mocked(fsMock.rename).mockRejectedValue(fsError('EPERM'));
    try {
      await writeFileAtomic(file, 'new');
    } finally {
      const actual = await vi.importActual<typeof import('fs/promises')>('fs/promises');
      vi.mocked(fsMock.rename).mockImplementation(actual.rename);
    }
    expect(await readFile(file, 'utf8')).toBe('new');
    expect(await readdir(dir)).toEqual(['doc.md']);
  });
});

describe('hashBytes', () => {
  it('is stable for equal content and differs otherwise', () => {
    expect(hashBytes('abc')).toBe(hashBytes(new TextEncoder().encode('abc')));
    expect(hashBytes('abc')).not.toBe(hashBytes('abd'));
  });
});
