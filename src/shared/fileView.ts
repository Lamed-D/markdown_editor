/**
 * @fileoverview Pure helpers for the simplified Markdown-only folder-path file view.
 * Filters strictly to Markdown documents and formats normalized relative folder paths.
 */

export interface FileTreeEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  children?: FileTreeEntry[];
  /** Last modification time (ms since epoch), when known. */
  mtimeMs?: number;
  /** Creation time (ms since epoch), when known. */
  birthtimeMs?: number;
}

/** Sidebar sort order . */
export type FileSortMode = 'natural' | 'name' | 'modified' | 'created';

export const FILE_SORT_MODES: readonly FileSortMode[] = ['natural', 'name', 'modified', 'created'];

/** Extra sidebar sort switches (sort menu: direction and "group by folder"). */
export interface FileSortOptions {
  /** Reverse the order of the chosen mode (names Z→A, times oldest first). */
  reverse?: boolean;
  /** Keep folders above files (default true). */
  groupFolders?: boolean;
}

/** Comparator for sidebar entries: folders first (optional), then by the chosen order (times: newest first). */
export function compareFileEntries(
  a: FileTreeEntry,
  b: FileTreeEntry,
  mode: FileSortMode,
  opts: FileSortOptions = {}
): number {
  if ((opts.groupFolders ?? true) && a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
  const base = compareByMode(a, b, mode);
  return opts.reverse ? -base : base;
}

function compareByMode(a: FileTreeEntry, b: FileTreeEntry, mode: FileSortMode): number {
  if (mode === 'modified' || mode === 'created') {
    const key = mode === 'modified' ? 'mtimeMs' : 'birthtimeMs';
    const diff = (b[key] ?? 0) - (a[key] ?? 0);
    if (diff !== 0) return diff;
  }
  if (mode === 'name') {
    const x = a.name.toLowerCase();
    const y = b.name.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  }
  return a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' });
}

/** Returns a recursively sorted copy of a directory tree. */
export function sortFileTree<T extends FileTreeEntry>(
  nodes: readonly T[],
  mode: FileSortMode,
  opts: FileSortOptions = {}
): T[] {
  return [...nodes]
    .sort((a, b) => compareFileEntries(a, b, mode, opts))
    .map((n) => (n.children ? { ...n, children: sortFileTree(n.children as T[], mode, opts) } : n));
}

export interface MarkdownPathItem {
  name: string;
  stem: string;
  ext: string;
  fullPath: string;
  folderPath: string;
  relativePath: string;
  mtimeMs?: number;
  birthtimeMs?: number;
}

export type FileViewMode = 'list' | 'tree';

export const STRICT_MARKDOWN_EXTS = new Set(['.md', '.markdown', '.mdown', '.mkd', '.mkdn']);

/** Everything the app opens as a document: Markdown plus plain text. */
export const DOCUMENT_EXTS = new Set([...STRICT_MARKDOWN_EXTS, '.txt']);

/** True for any file the app opens as a document (Markdown or plain text). */
export function isDocumentFile(filePath: string): boolean {
  const nameStart = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\')) + 1;
  const dot = filePath.lastIndexOf('.');
  // A leading dot is a hidden file's name, not an extension
  return dot > nameStart && DOCUMENT_EXTS.has(filePath.slice(dot).toLowerCase());
}

/** Normalize path separators to forward slashes and strip trailing slash (except root '/'). */
export function normalizeSlashes(rawPath: string): string {
  const replaced = rawPath.replace(/\\/g, '/');
  if (replaced.length > 1 && replaced.endsWith('/')) {
    return replaced.replace(/\/+$/, '') || '/';
  }
  return replaced;
}

/**
 * Shortens a path for display by dropping leading folders, so the part that tells two paths
 * apart (the end) stays: `C:\a\b\c\docs\notes` → `…\c\docs\notes`. Cuts at a separator when
 * one fits, keeping the path's own separator style.
 */
export function shortenPathStart(path: string, maxLength = 48): string {
  if (path.length <= maxLength) return path;
  const tail = path.slice(path.length - (maxLength - 1));
  const cut = tail.search(/[\\/]/);
  return `…${cut >= 0 && cut < tail.length - 1 ? tail.slice(cut) : tail}`;
}

/** Return true only for Markdown extensions (excludes plain `.txt` and non-markdown files). */
export function isMarkdownFile(filePath: string): boolean {
  const normalized = normalizeSlashes(filePath);
  const fileName = normalized.split('/').pop() ?? '';
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx <= 0) return false;
  const ext = fileName.slice(dotIdx).toLowerCase();
  return STRICT_MARKDOWN_EXTS.has(ext);
}

/** Split a filename into stem and extension for muted extension styling. */
export function splitFileNameAndExt(fileName: string): { stem: string; ext: string } {
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx <= 0) {
    return { stem: fileName, ext: '' };
  }
  return {
    stem: fileName.slice(0, dotIdx),
    ext: fileName.slice(dotIdx)
  };
}

/** Compute a clean relative folder label (`/` for root, `sub/dir` for nested folders). */
export function computeRelativeFolderPath(rootPath: string, filePath: string): string {
  const normRoot = normalizeSlashes(rootPath);
  const normFile = normalizeSlashes(filePath);
  const lastSlash = normFile.lastIndexOf('/');
  const parentDir = lastSlash > 0 ? normFile.slice(0, lastSlash) : '/';

  if (parentDir.toLowerCase() === normRoot.toLowerCase()) {
    return '/';
  }

  const prefix = normRoot === '/' ? '/' : `${normRoot}/`;
  if (parentDir.toLowerCase().startsWith(prefix.toLowerCase())) {
    const rel = parentDir.slice(prefix.length).replace(/^\/+|\/+$/g, '');
    return rel || '/';
  }

  return parentDir;
}

/**
 * Flatten a directory tree into a sorted list of Markdown-only items
 * annotated with their relative folder paths.
 */
export function flattenMarkdownFiles(
  nodes: FileTreeEntry[],
  rootPath: string,
  sortMode: FileSortMode = 'natural',
  opts: FileSortOptions = {}
): MarkdownPathItem[] {
  const out: MarkdownPathItem[] = [];
  const seen = new Set<string>();

  const walk = (items: FileTreeEntry[]) => {
    for (const item of items) {
      if (item.isDirectory) {
        if (item.children && item.children.length > 0) {
          walk(item.children);
        }
        continue;
      }
      if (!isMarkdownFile(item.path)) continue;
      const key = normalizeSlashes(item.path).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      const folderPath = computeRelativeFolderPath(rootPath, item.path);
      const { stem, ext } = splitFileNameAndExt(item.name);
      const relativePath = folderPath === '/' ? item.name : `${folderPath}/${item.name}`;
      out.push({
        name: item.name,
        stem,
        ext,
        fullPath: item.path,
        folderPath,
        relativePath,
        mtimeMs: item.mtimeMs,
        birthtimeMs: item.birthtimeMs
      });
    }
  };

  walk(nodes);

  const isTimeMode = sortMode === 'modified' || sortMode === 'created';
  // Default: names stay grouped by folder; time orders run across folders (newest first overall)
  const groupFolders = opts.groupFolders ?? !isTimeMode;
  const sign = opts.reverse ? -1 : 1;
  out.sort((a, b) => {
    if (groupFolders && a.folderPath !== b.folderPath) {
      if (a.folderPath === '/') return -1;
      if (b.folderPath === '/') return 1;
      return a.folderPath.localeCompare(b.folderPath, 'ko', { numeric: true });
    }
    if (sortMode === 'modified' || sortMode === 'created') {
      const key = sortMode === 'modified' ? 'mtimeMs' : 'birthtimeMs';
      const diff = (b[key] ?? 0) - (a[key] ?? 0);
      if (diff !== 0) return sign * diff;
    }
    if (sortMode === 'name') {
      const x = a.name.toLowerCase();
      const y = b.name.toLowerCase();
      return sign * (x < y ? -1 : x > y ? 1 : 0);
    }
    return sign * a.name.localeCompare(b.name, 'ko', { numeric: true });
  });

  return out;
}
