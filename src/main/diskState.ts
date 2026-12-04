/**
 * @fileoverview What each window last read from or wrote to disk for a document.
 *
 * The state is kept per window: when the same file is open in two windows, a save in one of
 * them must not make the other believe it has seen the new content.
 */

import { isInsideDir, normalizeFsPath } from './pathPolicy';

/**
 * What a window last saw on disk for a document: used to write it back in the same encoding
 * and to notice, at save time, that it was changed in the meantime.
 */
export interface DiskState {
  mtimeMs: number;
  size: number;
  hash: string;
  encoding: string;
  bom: boolean;
}

/** How long after a save a watcher event counts as the echo of that save. */
const SELF_WRITE_WINDOW_MS = 1500;

export class WindowDiskStates {
  private readonly states = new Map<number, Map<string, DiskState>>();
  private readonly selfWrites = new Map<number, Map<string, number>>();

  get(winId: number, filePath: string): DiskState | undefined {
    return this.states.get(winId)?.get(normalizeFsPath(filePath));
  }

  set(winId: number, filePath: string, state: DiskState): void {
    let perWin = this.states.get(winId);
    if (!perWin) {
      perWin = new Map();
      this.states.set(winId, perWin);
    }
    perWin.set(normalizeFsPath(filePath), state);
  }

  /** After a rename or move: the state of `fromPath`, and of everything under it, follows. */
  movePath(winId: number, fromPath: string, toPath: string): void {
    const perWin = this.states.get(winId);
    if (!perWin) return;
    const from = normalizeFsPath(fromPath);
    const to = normalizeFsPath(toPath);
    for (const [key, state] of [...perWin]) {
      if (key !== from && !isInsideDir(key, from)) continue;
      perWin.delete(key);
      perWin.set(to + key.slice(from.length), state);
    }
  }

  /** Records that `winId` itself is changing `filePath`, so its own watcher stays quiet. */
  markSelfWrite(winId: number, filePath: string, now = Date.now()): void {
    let perWin = this.selfWrites.get(winId);
    if (!perWin) {
      perWin = new Map();
      this.selfWrites.set(winId, perWin);
    }
    perWin.set(normalizeFsPath(filePath), now);
  }

  isRecentSelfWrite(winId: number, filePath: string, now = Date.now()): boolean {
    const at = this.selfWrites.get(winId)?.get(normalizeFsPath(filePath));
    return typeof at === 'number' && now - at < SELF_WRITE_WINDOW_MS;
  }

  dropWindow(winId: number): void {
    this.states.delete(winId);
    this.selfWrites.delete(winId);
  }
}
