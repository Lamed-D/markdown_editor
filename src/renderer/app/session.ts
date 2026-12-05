/**
 * @fileoverview Keys and shapes of what the renderer persists in localStorage / sessionStorage:
 * unsaved-draft snapshots, the reload-session snapshot and the sidebar file view / sort options.
 */
import { FILE_SORT_MODES, type FileSortMode, type FileSortOptions } from '../../shared/fileView';
import type { LineEnding } from '../../shared/settings';

export interface DraftSnapshot {
  savedAt: number;
  tabs: Array<{ title: string; filePath: string | null; content: string }>;
}

export const DRAFT_STORAGE_KEY = 'md_editor_unsaved_drafts_v1';

/**
 * Per-window snapshot of every open tab, written to sessionStorage right before a reload for a UI
 * language change and consumed on the next boot, so the reload loses no work (dirty or not).
 */
export const RELOAD_SESSION_KEY = 'md_editor_reload_session_v1';

export interface ReloadSessionSnapshot {
  savedAt: number;
  activeIndex: number;
  folderRoot: string | null;
  /** The "restore drafts" banner was still showing (its drafts are left untouched in localStorage). */
  pendingDraftBanner?: boolean;
  tabs: Array<{
    title: string;
    filePath: string | null;
    content: string;
    dirty: boolean;
    lineEnding: LineEnding;
    encoding?: string;
  }>;
}

/** Reads and removes the reload snapshot (only honoured when fresh, i.e. written by this reload). */
export function takeReloadSession(): ReloadSessionSnapshot | null {
  try {
    const raw = sessionStorage.getItem(RELOAD_SESSION_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(RELOAD_SESSION_KEY);
    const parsed = JSON.parse(raw) as ReloadSessionSnapshot;
    if (!parsed || !Array.isArray(parsed.tabs)) return null;
    if (Date.now() - (parsed.savedAt ?? 0) > 60_000) return null;
    return parsed;
  } catch {
    return null;
  }
}
export const FILE_VIEW_MODE_STORAGE_KEY = 'md_editor_file_view_mode_v1';
export const FILE_SORT_STORAGE_KEY = 'md_editor_file_sort_v1';

export const FILE_SORT_OPTS_STORAGE_KEY = 'md_editor_file_sort_opts_v1';

export function readStoredSortOptions(): Required<FileSortOptions> {
  try {
    const raw = JSON.parse(localStorage.getItem(FILE_SORT_OPTS_STORAGE_KEY) ?? '{}') as FileSortOptions;
    return { reverse: raw.reverse === true, groupFolders: raw.groupFolders !== false };
  } catch {
    return { reverse: false, groupFolders: true };
  }
}

export function readStoredSortMode(): FileSortMode {
  try {
    const v = localStorage.getItem(FILE_SORT_STORAGE_KEY);
    return FILE_SORT_MODES.includes(v as FileSortMode) ? (v as FileSortMode) : 'natural';
  } catch {
    return 'natural';
  }
}
