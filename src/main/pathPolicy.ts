/**
 * @fileoverview Path rules of the main process that do not need Electron: which paths a window
 * may change without asking, what counts as a plain file name, and which paths would make
 * Windows contact another machine. Kept separate so the rules can be tested directly.
 */

import { basename, dirname, isAbsolute, join, relative, resolve } from 'path';

export function normalizeFsPath(p: string): string {
  const full = resolve(p);
  return process.platform === 'win32' ? full.toLowerCase() : full;
}

export function isInsideDir(childPath: string, dirPath: string): boolean {
  const rel = relative(normalizeFsPath(dirPath), normalizeFsPath(childPath));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Where a sidebar item dropped on `destDir` would end up, or why it cannot move:
 * - `same`: it is already in that folder (nothing to do);
 * - `into-self`: a folder dropped on itself or on one of its own subfolders.
 */
export function moveIntoDirTarget(
  srcPath: string,
  destDir: string
): { target: string } | { refused: 'same' | 'into-self' } {
  const src = resolve(srcPath);
  if (isInsideDir(destDir, src)) return { refused: 'into-self' };
  if (normalizeFsPath(dirname(src)) === normalizeFsPath(destDir)) return { refused: 'same' };
  return { target: join(resolve(destDir), basename(src)) };
}

/** A name that stays in the folder it is joined to: no separators, no `..`, no reserved characters. */
export function isPlainFileName(name: string): boolean {
  if (!name || /^\.+$/.test(name)) return false;
  return !/[\\/:*?"<>|\u0000-\u001f]/.test(name);
}

/**
 * File name for a copied image. The name comes from the page (alt text, dropped file name), so
 * only its last segment is used and reserved characters are replaced.
 */
export function plainImageFileName(raw: string, fallback: string): string {
  const last = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = last.replace(/[:*?"<>|\u0000-\u001f]/g, '-').trim();
  return isPlainFileName(cleaned) ? cleaned : fallback;
}

/**
 * True for a path that makes Windows open a network connection just by being read:
 * `\\host\share\...`, `//host/share/...` and `\\?\UNC\...`. Drive paths in device syntax
 * (`\\?\C:\...`) are local.
 */
export function isNetworkPath(p: string, platform: string = process.platform): boolean {
  if (platform !== 'win32') return false;
  if (!/^[\\/]{2}/.test(p)) return false;
  return !/^[\\/]{2}[?.][\\/][a-zA-Z]:([\\/]|$)/.test(p);
}

/** `\\host\share` (lower case) of a network path, or null for a local path. */
export function networkShareRoot(p: string, platform: string = process.platform): string | null {
  if (!isNetworkPath(p, platform)) return null;
  const parts = p
    .replace(/^[\\/]{2}[?.][\\/]UNC[\\/]/i, '\\\\')
    .split(/[\\/]+/)
    .filter(Boolean);
  if (parts.length < 2) return null;
  return `\\\\${parts[0]}\\${parts[1]}`.toLowerCase();
}

/**
 * A network path named by document content is only followed when the document itself lives
 * on that share (the user already chose to work there).
 */
export function isNetworkPathAllowed(
  target: string,
  docPath: string | null | undefined,
  platform: string = process.platform
): boolean {
  if (!isNetworkPath(target, platform)) return true;
  const share = networkShareRoot(target, platform);
  return !!share && !!docPath && networkShareRoot(docPath, platform) === share;
}

/**
 * Folder an image is copied to. A folder asked for by the page (front matter `copy-images-to`)
 * is used only inside the document's folder or a folder the window opened; anything else falls
 * back to the folder from the user's own settings.
 */
export function resolveImageCopyDir(opts: {
  requested?: string | null;
  configured: string;
  baseDir: string;
  folderRoots?: Iterable<string>;
}): string {
  const toAbs = (folder: string): string => (isAbsolute(folder) ? resolve(folder) : resolve(opts.baseDir, folder));
  const configuredDir = toAbs(opts.configured || 'assets');
  if (!opts.requested) return configuredDir;
  const dir = toAbs(opts.requested);
  if (normalizeFsPath(dir) === normalizeFsPath(configuredDir)) return dir;
  if (isInsideDir(dir, opts.baseDir)) return dir;
  for (const root of opts.folderRoots ?? []) {
    if (isInsideDir(dir, root)) return dir;
  }
  return configuredDir;
}

/**
 * Paths each window may write without a confirmation: files the user picked, dropped or opened
 * from the OS in that window, and folders the user opened in it.
 */
export class PathGrants {
  private readonly files = new Map<number, Set<string>>();
  private readonly folders = new Map<number, Set<string>>();

  grantFile(winId: number, filePath: string): void {
    const set = this.files.get(winId) ?? new Set<string>();
    set.add(normalizeFsPath(filePath));
    this.files.set(winId, set);
  }

  grantFolder(winId: number, dirPath: string): void {
    const set = this.folders.get(winId) ?? new Set<string>();
    set.add(normalizeFsPath(dirPath));
    this.folders.set(winId, set);
  }

  hasFolder(winId: number, dirPath: string): boolean {
    return this.folders.get(winId)?.has(normalizeFsPath(dirPath)) ?? false;
  }

  /** Normalized paths of the files granted to a window. */
  fileGrants(winId: number): string[] {
    return [...(this.files.get(winId) ?? [])];
  }

  /** Normalized paths of the folders a window opened. */
  folderGrants(winId: number): string[] {
    return [...(this.folders.get(winId) ?? [])];
  }

  /** True for a granted file, or anything inside a folder the window opened. */
  isGranted(winId: number, targetPath: string): boolean {
    const key = normalizeFsPath(targetPath);
    if (this.files.get(winId)?.has(key)) return true;
    for (const root of this.folders.get(winId) ?? []) {
      if (isInsideDir(key, root)) return true;
    }
    return false;
  }

  /** After a rename: file grants for `fromPath` (or anything under it) follow to `toPath`. */
  movePath(winId: number, fromPath: string, toPath: string): void {
    const set = this.files.get(winId);
    if (!set) return;
    const from = normalizeFsPath(fromPath);
    const to = normalizeFsPath(toPath);
    for (const key of [...set]) {
      if (key !== from && !isInsideDir(key, from)) continue;
      set.delete(key);
      set.add(to + key.slice(from.length));
    }
  }

  /** True when any window was granted a file or folder on the share `target` is on. */
  coversNetworkShare(target: string, platform: string = process.platform): boolean {
    const share = networkShareRoot(target, platform);
    if (!share) return false;
    for (const map of [this.files, this.folders]) {
      for (const set of map.values()) {
        for (const granted of set) {
          if (networkShareRoot(granted, platform) === share) return true;
        }
      }
    }
    return false;
  }

  dropWindow(winId: number): void {
    this.files.delete(winId);
    this.folders.delete(winId);
  }
}
