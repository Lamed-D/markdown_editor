/**
 * @fileoverview Minimal file log for the main process (`<userData>/logs/main.log`), so that
 * failures which are deliberately non-fatal still leave a trace a user can attach to a report.
 */

import { appendFile, mkdir, rename, stat } from 'fs/promises';
import { join } from 'path';

const MAX_LOG_BYTES = 512 * 1024;

let logDir: string | null = null;
let queue: Promise<void> = Promise.resolve();

export function initLog(dir: string): void {
  logDir = dir;
}

export function getLogPath(): string | null {
  return logDir ? join(logDir, 'main.log') : null;
}

function describe(err: unknown): string {
  if (err instanceof Error) return err.stack ?? `${err.name}: ${err.message}`;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

async function append(line: string): Promise<void> {
  if (!logDir) return;
  const file = join(logDir, 'main.log');
  try {
    await mkdir(logDir, { recursive: true });
    const size = await stat(file).then(
      (st) => st.size,
      () => 0
    );
    // One previous file is kept, so the log never grows past about twice the limit
    if (size > MAX_LOG_BYTES) await rename(file, join(logDir, 'main.log.1')).catch(() => undefined);
    await appendFile(file, line, 'utf8');
  } catch {
    // Logging must never become a failure of its own
  }
}

/** Records a problem. Writes are queued so lines never interleave; never throws. */
export function logError(scope: string, err: unknown): void {
  const line = `${new Date().toISOString()} [${scope}] ${describe(err)}\n`;
  if (process.env['ELECTRON_RENDERER_URL']) console.error(line.trimEnd());
  queue = queue.then(() => append(line));
}
