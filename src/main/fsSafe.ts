/**
 * @fileoverview File-system helpers for the main process that must not lose data:
 * atomic writes (a crash mid-save never leaves a half-written file) and content hashing
 * used to tell a real external change from a touched timestamp.
 */

import { createHash, randomBytes } from 'crypto';
import { chmod, open, realpath, rename, stat, unlink, writeFile } from 'fs/promises';
import { basename, dirname, join } from 'path';

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export function hashBytes(data: Uint8Array | string): string {
  return createHash('sha1').update(data).digest('hex');
}

/** Follows a symlink so the link itself is kept and its target is what gets replaced. */
async function resolveWriteTarget(filePath: string): Promise<string> {
  try {
    return await realpath(filePath);
  } catch {
    return filePath;
  }
}

/**
 * Writes `data` to `filePath` so that the file is always either the old or the new content:
 * the bytes go to a temporary file in the same folder, are flushed to disk, and the temporary
 * file is then renamed over the target.
 *
 * When the folder does not allow that (no permission to create files, or the target is held
 * open by another program and cannot be replaced), it falls back to writing in place, which
 * is what the app did before. Errors from that final write are thrown to the caller.
 */
export async function writeFileAtomic(filePath: string, data: Uint8Array | string): Promise<void> {
  const target = await resolveWriteTarget(filePath);
  const tempPath = join(dirname(target), `.${basename(target)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);

  let mode: number | undefined;
  try {
    mode = (await stat(target)).mode;
  } catch {
    // New file: default permissions
  }

  let tempWritten = false;
  try {
    const handle = await open(tempPath, 'wx', mode);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    tempWritten = true;
    if (mode !== undefined) await chmod(tempPath, mode).catch(() => undefined);

    // On Windows a virus scanner or indexer can hold the target for a moment: retry briefly
    let lastError: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await rename(tempPath, target);
        return;
      } catch (err) {
        lastError = err;
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') break;
        await sleep(40 * (attempt + 1));
      }
    }
    throw lastError;
  } catch {
    if (tempWritten || (await stat(tempPath).catch(() => null))) {
      await unlink(tempPath).catch(() => undefined);
    }
    await writeFile(target, data);
  }
}
