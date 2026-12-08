/**
 * @fileoverview Shared user preferences schema (`conf.user.json` compatible)
 * and theme/shortcut definitions shared between Main, Preload, and Renderer.
 */

import { t } from './i18n';
import {
  DEFAULT_EXPORT_OPTIONS,
  normalizeExportOptions,
  parseDocStyle,
  type DocStyle,
  type ExportOptions
} from './exportModel';

/** Formats of File → Export that the "Export with Previous Settings" item can repeat. */
export const EXPORT_KINDS = ['html', 'pdf', 'docx', 'epub', 'latex', 'rtf', 'odt', 'mediawiki'] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

/** Code block line numbers (설정 → 마크다운 확장 → 코드 블록 줄 번호). */
export type CodeLineNumberMode = 'off' | 'code' | 'all';
export const CODE_LINE_NUMBER_MODES: readonly CodeLineNumberMode[] = ['off', 'code', 'all'];

export type ThemeId =
  'default' | 'newsprint' | 'night' | 'pixyll' | 'whitey' | 'mint' | 'lavender' | 'blossom' | 'sky' | 'dusk';
export type FontFamilyPreset = 'default' | 'serif' | 'sansSerif' | 'monospace';
export type ImageInsertAction = 'none' | 'copy' | 'upload';
export type LineEnding = 'lf' | 'crlf';
export type PdfPageSize = 'A4' | 'A3' | 'A5' | 'Letter' | 'Legal';
/** UI language preference: `auto` follows the OS display language (Korean → ko, anything else → en). */
export type LanguageSetting = 'auto' | 'ko' | 'en';

export interface TextReplacementRule {
  from: string;
  to: string;
}

export interface AppSettings {
  language: LanguageSetting;
  theme: ThemeId;
  /** Document style (보기 → 문서 스타일); a document's front matter `style:` overrides it. */
  documentStyle: DocStyle;
  /** Study style: handwriting font (Gaegu) for the cover title and card titles. */
  studyHandwriting: boolean;
  fontSize: number;
  fontFamily: FontFamilyPreset;
  enableDiagrams: boolean;
  enableInlineHtml: boolean;
  autoNumberMath: boolean;
  /**
   * Code block line numbers: `code` = blocks whose language is recognized (python, ts…),
   * `all` = every non-diagram block, `off` = none. Per-block info string options win.
   */
  codeLineNumbers: CodeLineNumberMode;
  spellcheckEnabled: boolean;
  /**
   * Spellchecker dictionaries (BCP-47 codes such as `ko`, `en-US`). Codes the platform does not
   * offer are skipped when applied; macOS always uses the OS checker and ignores this.
   */
  spellcheckLanguages: string[];
  smartQuotes: boolean;
  smartDashes: boolean;
  textReplacements: TextReplacementRule[];
  imageInsertAction: ImageInsertAction;
  imageCopyFolder: string;
  imageUseRelativePath: boolean;
  imageUploadCommand: string;
  pandocPath: string;
  insertFinalNewline: boolean;
  preserveSingleLineBreak: boolean;
  /** Indent the first line of every paragraph (공백 및 줄바꿈 → 첫 줄 들여쓰기). */
  indentFirstLine: boolean;
  /** Show hard line breaks as a faint `<br/>` marker (공백 및 줄바꿈 → <br/> 표시). */
  visibleBr: boolean;
  /** Auto-save documents that already have a file path . */
  autoSave: boolean;
  /** Keep a copy of every saved version (File → Version History). */
  versionHistory: boolean;
  /** Versions kept per document (1–200); older ones are deleted. */
  versionHistoryMax: number;
  /** Look for a newer release on GitHub once a day (only tells; nothing is installed). */
  checkForUpdates: boolean;
  /** Line ending used for new documents; opened files keep their detected ending. */
  defaultLineEnding: LineEnding;
  /** File name (without `.css`) of a user theme in `<userData>/themes`, or '' for built-in. */
  customTheme: string;
  /** Legacy PDF paper setting; the PDF export options' paper starts from it. */
  pdfPageSize: PdfPageSize;
  /** Options of the export dialog (paper, margins, fonts …), per format. */
  exportOptions: ExportOptions;
  /** Format last exported, for File → Export → Export with Previous Settings ('' = none yet). */
  lastExport: ExportKind | '';
  showStatusBar: boolean;
  showToolbar: boolean;
  /** Tab bar above the document (View → Tab Bar). */
  showTabBar: boolean;
  keyBinding: Record<string, string>;
}

/** Korean theme names (stable ids for menu shortcuts); use {@link themeLabel} for display. */
export const THEME_LABELS: Record<ThemeId, string> = {
  default: '기본 (GitHub)',
  newsprint: '세피아 (Newsprint)',
  night: '다크 (Night)',
  pixyll: '픽실 (Pixyll)',
  whitey: '화이티 (Whitey)',
  mint: '민트 (Mint)',
  lavender: '라벤더 (Lavender)',
  blossom: '블로섬 (Blossom)',
  sky: '스카이 (Sky)',
  dusk: '더스크 (Dusk)'
};

/**
 * Colors of each built-in theme for the small preview next to the theme picker
 * (page background, body text, accent); keep in step with `styles/themes.css`.
 */
export const THEME_SWATCHES: Record<ThemeId, { bg: string; text: string; accent: string }> = {
  default: { bg: '#ffffff', text: '#333333', accent: '#2563eb' },
  newsprint: { bg: '#f3efe6', text: '#2f2a24', accent: '#9a3412' },
  night: { bg: '#181a1f', text: '#e2e8f0', accent: '#60a5fa' },
  pixyll: { bg: '#ffffff', text: '#333333', accent: '#0074d9' },
  whitey: { bg: '#fcfcfc', text: '#222222', accent: '#4183c4' },
  mint: { bg: '#eefaee', text: '#1a3324', accent: '#1b6b3a' },
  lavender: { bg: '#f3effb', text: '#2e2640', accent: '#6d3fc0' },
  blossom: { bg: '#fdf1f2', text: '#3d2a2e', accent: '#b02f52' },
  sky: { bg: '#eef6fd', text: '#1f2f40', accent: '#1b65a8' },
  dusk: { bg: '#1e1b2e', text: '#e6e1f5', accent: '#b79cff' }
};

/** Built-in themes with a dark page: diagrams and code use their dark colors. */
export const DARK_THEMES: ReadonlySet<ThemeId> = new Set<ThemeId>(['night', 'dusk']);

/** Theme name in the current UI language (`THEME_LABELS` stays Korean for compatibility). */
export function themeLabel(id: ThemeId): string {
  return t(`theme.${id}` as const);
}

export const DEFAULT_SETTINGS: AppSettings = {
  language: 'auto',
  theme: 'default',
  documentStyle: 'default',
  studyHandwriting: true,
  fontSize: 16,
  fontFamily: 'default',
  enableDiagrams: true,
  enableInlineHtml: true,
  autoNumberMath: false,
  codeLineNumbers: 'code',
  spellcheckEnabled: false,
  spellcheckLanguages: ['ko', 'en-US'],
  smartQuotes: false,
  smartDashes: false,
  textReplacements: [
    { from: '->', to: '→' },
    { from: '<-', to: '←' },
    { from: '=>', to: '⇒' }
  ],
  imageInsertAction: 'none',
  imageCopyFolder: 'assets',
  imageUseRelativePath: true,
  imageUploadCommand: '',
  pandocPath: '',
  insertFinalNewline: false,
  preserveSingleLineBreak: true,
  indentFirstLine: false,
  visibleBr: false,
  autoSave: false,
  versionHistory: true,
  versionHistoryMax: 20,
  checkForUpdates: false,
  defaultLineEnding: 'lf',
  customTheme: '',
  pdfPageSize: 'A4',
  exportOptions: DEFAULT_EXPORT_OPTIONS,
  lastExport: '',
  showStatusBar: true,
  showToolbar: true,
  showTabBar: true,
  keyBinding: {}
};

const PDF_PAGE_SIZES: readonly PdfPageSize[] = ['A4', 'A3', 'A5', 'Letter', 'Legal'];

/** Export options from settings.json; older files only had `pdfPageSize`, which seeds the PDF paper. */
export function migrateExportOptions(raw: unknown, legacyPdfPageSize: unknown): ExportOptions {
  if (raw === undefined && PDF_PAGE_SIZES.includes(legacyPdfPageSize as PdfPageSize)) {
    return normalizeExportOptions({
      pdf: { ...DEFAULT_EXPORT_OPTIONS.pdf, page: { ...DEFAULT_EXPORT_OPTIONS.pdf.page, paper: legacyPdfPageSize } }
    });
  }
  return normalizeExportOptions(raw);
}

/** Detects the dominant line ending of a text (`crlf` when any CRLF is present). */
export function detectLineEnding(text: string): LineEnding {
  return /\r\n/.test(text) ? 'crlf' : 'lf';
}

/** Converts all line endings of `text` to the requested style. */
export function applyLineEnding(text: string, ending: LineEnding): string {
  const lf = text.replace(/\r\n?/g, '\n');
  return ending === 'crlf' ? lf.replace(/\n/g, '\r\n') : lf;
}

export function normalizeThemeId(value: unknown): ThemeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(THEME_LABELS, value)
    ? (value as ThemeId)
    : 'default';
}

/** A user theme name is a plain file stem: no path separators or reserved characters. */
export function isSafeThemeName(name: string): boolean {
  return name.length > 0 && name.length <= 80 && !/[\\/:*?"<>|]/.test(name) && !name.startsWith('.');
}

/** Inserts `filePath` at the front of a most-recently-used list (deduplicated, case-insensitive). */
export function pushRecentPath(list: readonly string[], filePath: string, max = 20): string[] {
  const norm = (p: string) => p.split('\\').join('/').toLowerCase();
  const key = norm(filePath);
  return [filePath, ...list.filter((p) => norm(p) !== key)].slice(0, max);
}

const SPELLCHECK_LANGUAGE_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

/**
 * Cleans a spellcheck language list (an array, or text such as "ko, en-US"): keeps well-formed
 * BCP-47 codes, drops duplicates (ignoring case) and falls back to the default when nothing
 * usable is left.
 */
export function normalizeSpellcheckLanguages(raw: unknown): string[] {
  const items: unknown[] = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,;]+/) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const code = item.trim();
    if (!SPELLCHECK_LANGUAGE_RE.test(code) || seen.has(code.toLowerCase())) continue;
    seen.add(code.toLowerCase());
    out.push(code);
  }
  return out.length ? out.slice(0, 8) : [...DEFAULT_SETTINGS.spellcheckLanguages];
}

/**
 * The configured spellcheck languages the platform has dictionaries for (matched ignoring case,
 * returned in the platform's spelling). Falls back to `en-US` when it is offered.
 */
export function pickSpellcheckLanguages(wanted: readonly string[], available: readonly string[]): string[] {
  const byLower = new Map(available.map((code) => [code.toLowerCase(), code]));
  const picked = wanted.map((code) => byLower.get(code.toLowerCase())).filter((code): code is string => Boolean(code));
  if (picked.length > 0) return [...new Set(picked)];
  const fallback = byLower.get('en-us');
  return fallback ? [fallback] : [];
}

export function mergeAppSettings(raw: Partial<AppSettings> | null | undefined): AppSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_SETTINGS,
      keyBinding: {},
      textReplacements: [...DEFAULT_SETTINGS.textReplacements],
      spellcheckLanguages: [...DEFAULT_SETTINGS.spellcheckLanguages]
    };
  }
  return {
    language: raw.language === 'ko' || raw.language === 'en' ? raw.language : 'auto',
    theme: normalizeThemeId(raw.theme),
    documentStyle: parseDocStyle(raw.documentStyle) ?? DEFAULT_SETTINGS.documentStyle,
    studyHandwriting:
      typeof raw.studyHandwriting === 'boolean' ? raw.studyHandwriting : DEFAULT_SETTINGS.studyHandwriting,
    fontSize:
      typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)
        ? Math.min(28, Math.max(12, Math.round(raw.fontSize)))
        : DEFAULT_SETTINGS.fontSize,
    fontFamily:
      raw.fontFamily === 'serif' ||
      raw.fontFamily === 'sansSerif' ||
      raw.fontFamily === 'monospace' ||
      raw.fontFamily === 'default'
        ? raw.fontFamily
        : DEFAULT_SETTINGS.fontFamily,
    enableDiagrams: typeof raw.enableDiagrams === 'boolean' ? raw.enableDiagrams : DEFAULT_SETTINGS.enableDiagrams,
    enableInlineHtml:
      typeof raw.enableInlineHtml === 'boolean' ? raw.enableInlineHtml : DEFAULT_SETTINGS.enableInlineHtml,
    autoNumberMath: typeof raw.autoNumberMath === 'boolean' ? raw.autoNumberMath : DEFAULT_SETTINGS.autoNumberMath,
    codeLineNumbers: CODE_LINE_NUMBER_MODES.includes(raw.codeLineNumbers as CodeLineNumberMode)
      ? (raw.codeLineNumbers as CodeLineNumberMode)
      : DEFAULT_SETTINGS.codeLineNumbers,
    spellcheckEnabled:
      typeof raw.spellcheckEnabled === 'boolean' ? raw.spellcheckEnabled : DEFAULT_SETTINGS.spellcheckEnabled,
    spellcheckLanguages: normalizeSpellcheckLanguages(raw.spellcheckLanguages),
    smartQuotes: typeof raw.smartQuotes === 'boolean' ? raw.smartQuotes : DEFAULT_SETTINGS.smartQuotes,
    smartDashes: typeof raw.smartDashes === 'boolean' ? raw.smartDashes : DEFAULT_SETTINGS.smartDashes,
    textReplacements: Array.isArray(raw.textReplacements)
      ? raw.textReplacements.filter((r): r is TextReplacementRule =>
          Boolean(r && typeof r.from === 'string' && r.from.length > 0 && typeof r.to === 'string')
        )
      : [...DEFAULT_SETTINGS.textReplacements],
    imageInsertAction:
      raw.imageInsertAction === 'copy' || raw.imageInsertAction === 'upload' || raw.imageInsertAction === 'none'
        ? raw.imageInsertAction
        : DEFAULT_SETTINGS.imageInsertAction,
    imageCopyFolder:
      typeof raw.imageCopyFolder === 'string' && raw.imageCopyFolder.trim()
        ? raw.imageCopyFolder.trim()
        : DEFAULT_SETTINGS.imageCopyFolder,
    imageUseRelativePath:
      typeof raw.imageUseRelativePath === 'boolean' ? raw.imageUseRelativePath : DEFAULT_SETTINGS.imageUseRelativePath,
    imageUploadCommand:
      typeof raw.imageUploadCommand === 'string' ? raw.imageUploadCommand : DEFAULT_SETTINGS.imageUploadCommand,
    pandocPath: typeof raw.pandocPath === 'string' ? raw.pandocPath.trim() : DEFAULT_SETTINGS.pandocPath,
    insertFinalNewline:
      typeof raw.insertFinalNewline === 'boolean' ? raw.insertFinalNewline : DEFAULT_SETTINGS.insertFinalNewline,
    preserveSingleLineBreak:
      typeof raw.preserveSingleLineBreak === 'boolean'
        ? raw.preserveSingleLineBreak
        : DEFAULT_SETTINGS.preserveSingleLineBreak,
    indentFirstLine: typeof raw.indentFirstLine === 'boolean' ? raw.indentFirstLine : DEFAULT_SETTINGS.indentFirstLine,
    visibleBr: typeof raw.visibleBr === 'boolean' ? raw.visibleBr : DEFAULT_SETTINGS.visibleBr,
    autoSave: typeof raw.autoSave === 'boolean' ? raw.autoSave : DEFAULT_SETTINGS.autoSave,
    versionHistory: typeof raw.versionHistory === 'boolean' ? raw.versionHistory : DEFAULT_SETTINGS.versionHistory,
    versionHistoryMax:
      typeof raw.versionHistoryMax === 'number' && Number.isFinite(raw.versionHistoryMax)
        ? Math.min(200, Math.max(1, Math.round(raw.versionHistoryMax)))
        : DEFAULT_SETTINGS.versionHistoryMax,
    checkForUpdates: typeof raw.checkForUpdates === 'boolean' ? raw.checkForUpdates : DEFAULT_SETTINGS.checkForUpdates,
    defaultLineEnding: raw.defaultLineEnding === 'crlf' ? 'crlf' : 'lf',
    customTheme: typeof raw.customTheme === 'string' && isSafeThemeName(raw.customTheme) ? raw.customTheme : '',
    pdfPageSize: PDF_PAGE_SIZES.includes(raw.pdfPageSize as PdfPageSize)
      ? (raw.pdfPageSize as PdfPageSize)
      : DEFAULT_SETTINGS.pdfPageSize,
    exportOptions: migrateExportOptions(raw.exportOptions, raw.pdfPageSize),
    lastExport: EXPORT_KINDS.includes(raw.lastExport as ExportKind) ? (raw.lastExport as ExportKind) : '',
    showStatusBar: typeof raw.showStatusBar === 'boolean' ? raw.showStatusBar : DEFAULT_SETTINGS.showStatusBar,
    showToolbar: typeof raw.showToolbar === 'boolean' ? raw.showToolbar : DEFAULT_SETTINGS.showToolbar,
    showTabBar: typeof raw.showTabBar === 'boolean' ? raw.showTabBar : DEFAULT_SETTINGS.showTabBar,
    keyBinding:
      raw.keyBinding && typeof raw.keyBinding === 'object' && !Array.isArray(raw.keyBinding)
        ? Object.fromEntries(
            Object.entries(raw.keyBinding).filter(
              (entry): entry is [string, string] => typeof entry[0] === 'string' && typeof entry[1] === 'string'
            )
          )
        : {}
  };
}

/**
 * Removes line (`//`) and block comments from JSON-with-comments text. String contents are
 * left alone, so a value such as `"http://host"` survives.
 */
export function stripJsonComments(raw: string): string {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '"') {
      const start = i++;
      while (i < raw.length && raw[i] !== '"') i += raw[i] === '\\' ? 2 : 1;
      out += raw.slice(start, ++i);
    } else if (ch === '/' && raw[i + 1] === '/') {
      while (i < raw.length && raw[i] !== '\n') i++;
    } else if (ch === '/' && raw[i + 1] === '*') {
      const end = raw.indexOf('*/', i + 2);
      i = end === -1 ? raw.length : end + 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}
