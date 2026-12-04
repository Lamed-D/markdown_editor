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

/** Errors that mean "this folder or file does not allow that", not "the data could not be stored". */
const PERMISSION_CODES = new Set(['EACCES', 'EPERM', 'EROFS']);
/** Rename failures worth retrying, and worth an in-place write when they persist. */
const REPLACE_BLOCKED_CODES = new Set(['EACCES', 'EPERM', 'EBUSY']);

function errorCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | null)?.code;
}

/**
 * Writes `data` to `filePath` so that the file is always either the old or the new content:
 * the bytes go to a temporary file in the same folder, are flushed to disk, and the temporary
 * file is then renamed over the target.
 *
 * It falls back to writing in place (what the app did before) in two cases only: the folder
 * does not allow creating the temporary file, or the complete temporary file cannot replace
 * the target because the target is locked or protected. A failure while writing the data
 * (disk full, quota, I/O error) is never followed by an in-place write, which would truncate
 * the file this function protects: the temporary file is removed and the error is thrown.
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

  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(tempPath, 'wx', mode);
  } catch (err) {
    if (!PERMISSION_CODES.has(errorCode(err) ?? '')) throw err;
    // No right to create files here, but the document itself may still be writable
    await writeFile(target, data);
    return;
  }

  let renameError: unknown;
  try {
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (mode !== undefined) await chmod(tempPath, mode).catch(() => undefined);

    // On Windows a virus scanner or indexer can hold the target for a moment: retry briefly
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await rename(tempPath, target);
        return;
      } catch (err) {
        renameError = err;
        if (!REPLACE_BLOCKED_CODES.has(errorCode(err) ?? '')) break;
        await sleep(40 * (attempt + 1));
      }
    }
  } catch (err) {
    await unlink(tempPath).catch(() => undefined);
    throw err;
  }

  await unlink(tempPath).catch(() => undefined);
  if (!REPLACE_BLOCKED_CODES.has(errorCode(renameError) ?? '')) throw renameError;
  // The data was written completely once, so this is not a space problem: the target is
  // held open or cannot be replaced, and writing into it is the only way left.
  await writeFile(target, data);
}
