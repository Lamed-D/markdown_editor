/**
 * @fileoverview Progress of a running export, sent to the exporting window (its progress toast)
 * and shown on the taskbar button, plus the cancel flag the toast's Cancel button sets.
 */
import type { BrowserWindow, WebContents } from 'electron';
import type { ExportDoc } from '../../shared/exportModel';

/** Steps of an export after the renderer has built its document. */
export type ExportPhase = 'save' | 'images' | 'build' | 'print' | 'write' | 'pandoc';

export interface ExportProgressInfo {
  phase: ExportPhase;
  done?: number;
  total?: number;
}

/** Exports in progress, by the sender's id: `cancelled` is set by `export:cancel`. */
const running = new Map<number, { cancelled: boolean }>();

export interface ExportProgress {
  step(phase: ExportPhase, done?: number, total?: number): void;
  readonly cancelled: boolean;
  /** Clears the taskbar indicator and forgets the export. */
  end(): void;
}

export function startExportProgress(win: BrowserWindow, sender: WebContents): ExportProgress {
  const entry = { cancelled: false };
  running.set(sender.id, entry);
  return {
    step(phase, done, total) {
      if (!sender.isDestroyed()) {
        const info: ExportProgressInfo = { phase, ...(total ? { done: done ?? 0, total } : {}) };
        sender.send('export:progress', info);
      }
      if (win.isDestroyed()) return;
      // 2 = indeterminate (Windows shows a moving bar); the save dialog is a wait, not progress
      if (phase === 'save') win.setProgressBar(-1);
      else win.setProgressBar(total ? Math.min(1, (done ?? 0) / total) : 2);
    },
    get cancelled() {
      return entry.cancelled;
    },
    end() {
      if (running.get(sender.id) === entry) running.delete(sender.id);
      if (!win.isDestroyed()) win.setProgressBar(-1);
    }
  };
}

/** Marks the sender's export as cancelled; it stops at its next step. */
export function cancelExport(senderId: number): boolean {
  const entry = running.get(senderId);
  if (!entry) return false;
  entry.cancelled = true;
  return true;
}

/** Pictures the DOCX builder has to load or draw: images, and math / diagrams without a PNG. */
export function countDocxAssets(doc: ExportDoc): number {
  let count = 0;
  // the model is a tree (no cycles); a picture used twice is loaded twice, so it counts twice
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const obj = value as Record<string, unknown>;
    if (typeof obj.svg === 'string' && typeof obj.width === 'number' && !obj.png) count++;
    else if (typeof obj.src === 'string' && typeof obj.alt === 'string') count++;
    for (const key of Object.keys(obj)) {
      const child = obj[key];
      if (child && typeof child === 'object') visit(child);
    }
  };
  visit(doc.blocks);
  visit(doc.footnotes);
  return count;
}
