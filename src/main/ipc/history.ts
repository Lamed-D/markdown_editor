/**
 * @fileoverview Version history IPC: records a version after each save and lets the page list
 * and read the versions of a document it may already open.
 */

import { app, BrowserWindow } from 'electron';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { decodeTextBuffer } from '../../shared/textEncoding';
import { listHistory, readHistory, recordHistory, type HistoryEntry } from '../history';
import { logError } from '../log';
import { handleIpc, mayWriteWithoutAsking } from '../security';
import { state } from '../state';

function historyRoot(): string {
  return join(app.getPath('userData'), 'history');
}

/**
 * Called just before a save replaces `filePath`: when the document has no versions yet, the
 * text on disk becomes the first one, so the state before the first edit can be restored too.
 */
export async function seedVersionHistory(filePath: string, encoding?: string | null): Promise<void> {
  if (!state.cachedSettings.versionHistory) return;
  try {
    if ((await listHistory(historyRoot(), filePath)).length > 0) return;
    const buf = await readFile(filePath);
    const { text } = decodeTextBuffer(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), encoding);
    await recordHistory(historyRoot(), filePath, text, { max: state.cachedSettings.versionHistoryMax });
  } catch (err) {
    // A new file (nothing on disk yet) has nothing to seed
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') logError('history:seed', err);
  }
}

/** Stores the text just saved. Never fails the save. */
export async function recordSavedVersion(filePath: string, content: string): Promise<void> {
  if (!state.cachedSettings.versionHistory) return;
  try {
    await recordHistory(historyRoot(), filePath, content, { max: state.cachedSettings.versionHistoryMax });
  } catch (err) {
    logError('history:record', err);
  }
}

export function registerHistoryIpc(): void {
  // Only for documents this window may already write (it opened or saved them)
  handleIpc('history:list', async (evt, filePath: string): Promise<HistoryEntry[]> => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (!win || typeof filePath !== 'string' || !mayWriteWithoutAsking(win, filePath)) return [];
    return listHistory(historyRoot(), filePath);
  });

  handleIpc('history:read', async (evt, payload: { filePath: string; id: string }): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (!win || typeof payload?.filePath !== 'string' || !mayWriteWithoutAsking(win, payload.filePath)) return null;
    return readHistory(historyRoot(), payload.filePath, payload.id);
  });
}
