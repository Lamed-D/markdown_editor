/**
 * @fileoverview The localized application menu: accelerator overrides from `keyBinding`, the shortcut
 * catalog, label translation and `buildMenu`.
 */

import { app, Menu, shell } from 'electron';
import { HELP_GUIDE_ORDER, helpGuideCommandId } from '../shared/helpGuides';
import { menuLabel, t } from '../shared/i18n';
import { THEME_LABELS, themeLabel, type AppSettings, type ThemeId } from '../shared/settings';
import { effectiveAccelerator } from '../shared/shortcuts';
import { logError } from './log';
import { getSettingsPath, toggleSetting } from './appSettings';
import {
  getTargetWindow,
  createWindow,
  openHelpGuideWindow,
  showAboutDialog,
  sendMenuAction,
  getUiState,
  sendAction
} from './windows';
import {
  clearRecentFiles,
  showOpenError,
  openPathInWindow,
  openBundledDoc,
  openMarkdownDialog,
  openFolderDialog
} from './documents';
import { ensureThemesDir, refreshUserThemes } from './themes';
import { importDocumentWithPandoc } from './pandoc';
import { checkForUpdatesInteractive } from './updates';
import { state } from './state';

/** Built-in accelerator per menu label, recorded while the menu template is built. */
const defaultAccelerators = new Map<string, string>();

/**
 * Accelerator for a menu label: the user's `keyBinding` override if present ('' removes it),
 * otherwise the built-in default. Invalid overrides fall back to the default.
 */
function resolveAcc(label: string, defaultAcc?: string): string | undefined {
  if (!defaultAccelerators.has(label)) defaultAccelerators.set(label, defaultAcc ?? '');
  const acc = effectiveAccelerator(
    label,
    defaultAccelerators.get(label) ?? defaultAcc ?? '',
    state.cachedSettings.keyBinding
  );
  return acc || undefined;
}

/** Submenus whose items are data (file paths, user themes), not commands. */
const NON_COMMAND_SUBMENUS = new Set(['최근 파일 열기', '인코딩 지정하여 다시 열기']);

/**
 * Applies user shortcuts to EVERY command in the template (not only items built with `withAcc`)
 * and records the catalog shown in Settings → 단축키.
 */
function applyCustomAccelerators(items: Electron.MenuItemConstructorOptions[], path: string[]): void {
  for (const item of items) {
    if (item.type === 'separator' || !item.label) continue;
    if (Array.isArray(item.submenu)) {
      if (!NON_COMMAND_SUBMENUS.has(item.label)) {
        applyCustomAccelerators(item.submenu as Electron.MenuItemConstructorOptions[], [...path, displayLabel(item)]);
      }
      continue;
    }
    if (!item.click && !item.role) continue;
    const label = item.label;
    const def = defaultAccelerators.has(label)
      ? (defaultAccelerators.get(label) ?? '')
      : typeof item.accelerator === 'string'
        ? item.accelerator
        : '';
    if (!defaultAccelerators.has(label)) defaultAccelerators.set(label, def);
    const acc = effectiveAccelerator(label, def, state.cachedSettings.keyBinding);
    if (acc) {
      item.accelerator = acc;
      // A user-assigned key must really trigger the item (some defaults are display-only hints)
      if (acc !== def) item.registerAccelerator = true;
    } else {
      delete item.accelerator;
    }
    if (!state.shortcutCatalog.some((e) => e.label === label)) {
      const display = displayLabel(item);
      state.shortcutCatalog.push({ label, display, path: [...path, display].join(' › '), defaultAcc: def, acc });
    }
  }
}

/**
 * Display text for menu items whose label is a data-derived id (e.g. themes), set while the
 * template is built. Everything else is translated from its Korean id by `menuLabel`.
 */
const menuDisplayOverrides = new WeakMap<Electron.MenuItemConstructorOptions, string>();

function displayLabel(item: Electron.MenuItemConstructorOptions): string {
  return menuDisplayOverrides.get(item) ?? menuLabel(item.label ?? '');
}

/**
 * Final pass after shortcuts are applied: replaces each Korean label id with its display text
 * in the current UI language. Unmapped labels (file paths, encodings) stay as they are.
 */
function translateMenuLabels(items: Electron.MenuItemConstructorOptions[]): void {
  for (const item of items) {
    if (item.type === 'separator') continue;
    if (item.label) item.label = displayLabel(item);
    if (Array.isArray(item.submenu)) translateMenuLabels(item.submenu as Electron.MenuItemConstructorOptions[]);
  }
}

function withAcc(
  label: string,
  defaultAcc: string | undefined,
  opts: Omit<Electron.MenuItemConstructorOptions, 'label' | 'accelerator'>
): Electron.MenuItemConstructorOptions {
  const acc = resolveAcc(label, defaultAcc);
  return {
    label,
    ...(acc ? { accelerator: acc } : {}),
    ...opts
  };
}

/** Registers the display text of a menu item whose label is a data-derived id. */
function withDisplay(item: Electron.MenuItemConstructorOptions, display: string): Electron.MenuItemConstructorOptions {
  menuDisplayOverrides.set(item, display);
  return item;
}

/** Encodings offered by "Reopen with Encoding" (labels translated at use time). */
function reopenEncodings(): Array<{ label: string; encoding: string }> {
  return [
    { label: 'UTF-8', encoding: 'utf-8' },
    { label: 'UTF-16 LE', encoding: 'utf-16le' },
    { label: 'UTF-16 BE', encoding: 'utf-16be' },
    { label: t('encoding.euckr'), encoding: 'euc-kr' },
    { label: t('encoding.shiftJis'), encoding: 'shift_jis' },
    { label: t('encoding.gb18030'), encoding: 'gb18030' },
    { label: t('encoding.big5'), encoding: 'big5' },
    { label: t('encoding.windows1252'), encoding: 'windows-1252' }
  ];
}

export function buildMenu(): void {
  const win = getTargetWindow();
  const ui = getUiState(win);
  const userThemes = state.cachedUserThemes;

  // Label = Korean guide title (stable shortcut id); translated by translateMenuLabels.
  const helpGuideItems: Electron.MenuItemConstructorOptions[] = HELP_GUIDE_ORDER.map((id, idx) => ({
    label: helpGuideCommandId(id),
    ...(idx === 0 ? { accelerator: resolveAcc(helpGuideCommandId(id), 'F1') } : {}),
    click: () => openHelpGuideWindow(id)
  }));

  const recentItems: Electron.MenuItemConstructorOptions[] =
    state.recentFiles.length === 0
      ? [{ label: '(최근 파일 없음)', enabled: false }]
      : state.recentFiles.map((p) => ({
          label: p.length > 90 ? `…${p.slice(-88)}` : p,
          click: () => void openPathInWindow(getTargetWindow(), p)
        }));

  const builtinThemes: Array<[ThemeId, string]> = Object.entries(THEME_LABELS) as Array<[ThemeId, string]>;

  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: '파일',
      submenu: [
        withAcc('새로 만들기', 'CmdOrCtrl+N', { click: () => createWindow(undefined, { blank: true }) }),
        withAcc('새 탭', 'CmdOrCtrl+T', { click: () => sendMenuAction('menu:newTab') }),
        { type: 'separator' },
        withAcc('열기...', 'CmdOrCtrl+O', {
          click: async () => {
            const target = getTargetWindow();
            try {
              const res = await openMarkdownDialog(target);
              if (res && target) target.webContents.send('menu:opened', res);
            } catch (err) {
              logError('menu:open', err);
              if (target && !target.isDestroyed()) void showOpenError(target, '', err);
            }
          }
        }),
        withAcc('폴더 열기...', 'CmdOrCtrl+Shift+O', {
          click: async () => {
            const target = getTargetWindow();
            const res = await openFolderDialog(target);
            if (res && target) target.webContents.send('menu:folderOpened', res);
          }
        }),
        withAcc('빠른 열기...', 'CmdOrCtrl+P', { click: () => sendMenuAction('menu:quickOpen') }),
        {
          label: '최근 파일 열기',
          submenu: [
            ...recentItems,
            { type: 'separator' },
            {
              label: '목록 지우기',
              enabled: state.recentFiles.length > 0,
              click: () => void clearRecentFiles()
            }
          ]
        },
        withAcc('닫은 파일 다시 열기', 'CmdOrCtrl+Shift+T', { click: () => sendAction('reopenClosed') }),
        { type: 'separator' },
        withAcc('저장', 'CmdOrCtrl+S', { click: () => sendMenuAction('menu:requestSave', false) }),
        withAcc('다른 이름으로 저장...', 'CmdOrCtrl+Shift+S', {
          click: () => sendMenuAction('menu:requestSave', true)
        }),
        withAcc('모두 저장', undefined, { click: () => sendAction('saveAll') }),
        {
          label: '자동 저장',
          type: 'checkbox',
          checked: state.cachedSettings.autoSave,
          click: (item) => void toggleSetting('autoSave', item.checked)
        },
        { type: 'separator' },
        withAcc('디스크에서 다시 불러오기', undefined, {
          enabled: ui.hasFile,
          click: () => sendAction('reloadFromDisk')
        }),
        withAcc('버전 기록...', undefined, {
          enabled: ui.hasFile,
          click: () => sendAction('versionHistory')
        }),
        {
          label: '인코딩 지정하여 다시 열기',
          enabled: ui.hasFile,
          submenu: reopenEncodings().map((e) => ({
            label: e.label,
            click: () => sendAction('reloadFromDisk', e.encoding)
          }))
        },
        withAcc('파일 위치 열기', undefined, {
          enabled: ui.hasFile,
          click: () => {
            const target = getTargetWindow();
            const p = target ? state.windowActivePaths.get(target.id) : null;
            if (p) shell.showItemInFolder(p);
          }
        }),
        { type: 'separator' },
        withAcc('복제', undefined, { click: () => sendAction('duplicate') }),
        withAcc('이름 바꾸기...', undefined, { enabled: ui.hasFile, click: () => sendAction('rename') }),
        withAcc('이동...', undefined, { enabled: ui.hasFile, click: () => sendAction('moveTo') }),
        withAcc('속성', undefined, { click: () => sendAction('properties') }),
        { type: 'separator' },
        {
          label: '가져오기...',
          click: async () => {
            const target = getTargetWindow();
            try {
              const res = await importDocumentWithPandoc(target);
              if (res && target) target.webContents.send('menu:opened', res);
            } catch (err) {
              logError('menu:import', err);
              if (target && !target.isDestroyed()) void showOpenError(target, '', err);
            }
          }
        },
        {
          label: '내보내기',
          submenu: [
            { label: 'HTML로 내보내기...', click: () => sendMenuAction('menu:export', 'html') },
            { label: 'PDF로 내보내기...', click: () => sendMenuAction('menu:export', 'pdf') },
            { type: 'separator' },
            { label: 'Word (.docx)로 내보내기...', click: () => sendMenuAction('menu:export', 'docx') },
            { label: 'EPUB (.epub)로 내보내기...', click: () => sendMenuAction('menu:export', 'epub') },
            { label: 'LaTeX (.tex)로 내보내기...', click: () => sendMenuAction('menu:export', 'latex') },
            { label: 'RTF (.rtf)로 내보내기...', click: () => sendMenuAction('menu:export', 'rtf') },
            { label: 'OpenOffice (.odt)로 내보내기...', click: () => sendMenuAction('menu:export', 'odt') },
            { label: 'MediaWiki로 내보내기...', click: () => sendMenuAction('menu:export', 'mediawiki') },
            { type: 'separator' },
            withAcc('이전 설정으로 내보내기', undefined, { click: () => sendAction('exportPrevious') })
          ]
        },
        withAcc('인쇄...', 'CmdOrCtrl+Shift+P', {
          click: () => getTargetWindow()?.webContents.print()
        }),
        { type: 'separator' },
        withAcc('탭 닫기', 'CmdOrCtrl+W', { click: () => sendMenuAction('menu:closeTab') }),
        withAcc('창 닫기', 'CmdOrCtrl+Shift+W', { click: () => getTargetWindow()?.close() }),
        { type: 'separator' },
        withAcc('환경설정...', 'CmdOrCtrl+,', { click: () => sendMenuAction('menu:openSettings') }),
        { type: 'separator' },
        withAcc('종료', undefined, { click: () => app.quit() })
      ]
    },
    {
      label: '편집',
      submenu: [
        // Routed to the editor's own history (native webContents.undo() bypasses it)
        withAcc('실행 취소', 'CmdOrCtrl+Z', { click: () => sendAction('undo') }),
        withAcc('다시 실행', 'CmdOrCtrl+Y', { click: () => sendAction('redo') }),
        { type: 'separator' },
        { role: 'cut', label: '잘라내기', accelerator: 'CmdOrCtrl+X' },
        { role: 'copy', label: '복사', accelerator: 'CmdOrCtrl+C' },
        { role: 'paste', label: '붙여넣기', accelerator: 'CmdOrCtrl+V' },
        {
          label: '다음으로 복사 / 붙여넣기',
          submenu: [
            withAcc('마크다운으로 복사', 'CmdOrCtrl+Shift+C', { click: () => sendAction('copyAsMarkdown') }),
            withAcc('HTML 코드로 복사', undefined, { click: () => sendAction('copyAsHtml') }),
            withAcc('일반 텍스트로 복사', undefined, { click: () => sendAction('copyAsPlain') }),
            withAcc('MS Word로 복사', undefined, { click: () => sendAction('copyToWord') }),
            withAcc('테마 스타일 없이 복사', undefined, { click: () => sendAction('copyNoTheme') }),
            { type: 'separator' },
            withAcc('일반 텍스트로 붙여넣기', 'CmdOrCtrl+Shift+V', { click: () => sendAction('pastePlain') })
          ]
        },
        { type: 'separator' },
        { role: 'selectAll', label: '전체 선택', accelerator: 'CmdOrCtrl+A' },
        {
          label: '선택',
          submenu: [
            withAcc('스타일 범위 선택', 'CmdOrCtrl+E', { click: () => sendAction('select', 'styled') }),
            withAcc('단어 선택', 'CmdOrCtrl+D', { click: () => sendAction('select', 'word') }),
            withAcc('줄 / 문장 선택', 'CmdOrCtrl+L', { click: () => sendAction('select', 'sentence') }),
            withAcc('문단 / 블록 선택', undefined, { click: () => sendAction('select', 'block') })
          ]
        },
        {
          label: '삭제',
          submenu: [
            withAcc('단어 삭제', 'CmdOrCtrl+Shift+D', { click: () => sendAction('delete', 'word') }),
            withAcc('스타일 범위 삭제', undefined, { click: () => sendAction('delete', 'styled') }),
            withAcc('줄 / 문장 삭제', undefined, { click: () => sendAction('delete', 'sentence') }),
            withAcc('문단 / 블록 삭제', undefined, { click: () => sendAction('delete', 'block') })
          ]
        },
        {
          label: '이동',
          submenu: [
            withAcc('맨 위로', undefined, { click: () => sendAction('jump', 'top') }),
            withAcc('선택 영역으로', 'CmdOrCtrl+J', { click: () => sendAction('jump', 'selection') }),
            withAcc('맨 아래로', undefined, { click: () => sendAction('jump', 'bottom') })
          ]
        },
        { type: 'separator' },
        withAcc('블록 원문 편집', 'CmdOrCtrl+Alt+E', { click: () => sendAction('editBlockSource') }),
        withAcc('서식 원문 편집', 'CmdOrCtrl+Alt+M', { click: () => sendAction('editMarkSource') }),
        { type: 'separator' },
        {
          label: '수식 도구',
          submenu: [
            { label: '모든 수식 새로고침', click: () => sendMenuAction('menu:format', 'refreshMath') },
            { type: 'separator' },
            withAcc('MathML로 복사', undefined, { click: () => sendAction('copyMathML') }),
            withAcc('TeX로 복사', undefined, { click: () => sendAction('copyTeX') }),
            { type: 'separator' },
            {
              label: '수식 자동 번호',
              type: 'checkbox',
              checked: state.cachedSettings.autoNumberMath,
              click: (item) => void toggleSetting('autoNumberMath', item.checked)
            }
          ]
        },
        {
          label: '이미지 도구',
          submenu: [
            withAcc('로컬 이미지 삽입...', 'CmdOrCtrl+Shift+I', { click: () => sendMenuAction('menu:insertImage') }),
            {
              label: '로컬 이미지 삽입 시',
              submenu: (
                [
                  ['none', '아무것도 하지 않음 (경로 그대로)'],
                  ['copy', '지정 폴더로 이미지 복사'],
                  ['upload', '이미지 업로더로 업로드']
                ] as Array<[AppSettings['imageInsertAction'], string]>
              ).map(([value, label]) => ({
                label,
                type: 'radio' as const,
                checked: state.cachedSettings.imageInsertAction === value,
                click: () => void toggleSetting('imageInsertAction', value)
              }))
            },
            {
              label: '가능하면 상대 경로 사용',
              type: 'checkbox',
              checked: state.cachedSettings.imageUseRelativePath,
              click: (item) => void toggleSetting('imageUseRelativePath', item.checked)
            },
            { type: 'separator' },
            { label: '이미지 전체 설정...', click: () => sendAction('openSettingsPane', 'image') }
          ]
        },
        {
          label: '코드 도구',
          submenu: [
            withAcc('코드 내용 복사', undefined, { click: () => sendAction('copyCodeContent') }),
            { type: 'separator' },
            withAcc('선택 영역 자동 들여쓰기', undefined, { click: () => sendAction('codeIndent', 'selection') }),
            withAcc('전체 코드 자동 들여쓰기', undefined, { click: () => sendAction('codeIndent', 'all') })
          ]
        },
        {
          label: '공백 및 줄바꿈',
          submenu: [
            {
              label: 'Windows 줄 끝 (CRLF)',
              type: 'radio',
              checked: ui.lineEnding === 'crlf',
              click: () => sendAction('lineEnding', 'crlf')
            },
            {
              label: 'Unix 줄 끝 (LF)',
              type: 'radio',
              checked: ui.lineEnding === 'lf',
              click: () => sendAction('lineEnding', 'lf')
            },
            { type: 'separator' },
            {
              label: '저장 시 마지막 줄바꿈 추가',
              type: 'checkbox',
              checked: state.cachedSettings.insertFinalNewline,
              click: (item) => void toggleSetting('insertFinalNewline', item.checked)
            },
            { type: 'separator' },
            {
              label: '문단 첫 줄 들여쓰기',
              type: 'checkbox',
              checked: state.cachedSettings.indentFirstLine,
              click: (item) => void toggleSetting('indentFirstLine', item.checked)
            },
            {
              label: '단일 줄바꿈 유지',
              type: 'checkbox',
              checked: state.cachedSettings.preserveSingleLineBreak,
              click: (item) => void toggleSetting('preserveSingleLineBreak', item.checked)
            },
            {
              label: '<br/> 표시',
              type: 'checkbox',
              checked: state.cachedSettings.visibleBr,
              click: (item) => void toggleSetting('visibleBr', item.checked)
            }
          ]
        },
        {
          label: '스마트 문장 부호',
          submenu: [
            {
              label: '스마트 인용 (“...” / ‘...’)',
              type: 'checkbox',
              checked: state.cachedSettings.smartQuotes,
              click: (item) => void toggleSetting('smartQuotes', item.checked)
            },
            {
              label: '스마트 대시 (– / — / …)',
              type: 'checkbox',
              checked: state.cachedSettings.smartDashes,
              click: (item) => void toggleSetting('smartDashes', item.checked)
            },
            { label: '텍스트 대치 규칙 편집...', click: () => sendAction('openSettingsPane', 'editor') }
          ]
        },
        { type: 'separator' },
        {
          label: '찾기 및 바꾸기',
          submenu: [
            withAcc('찾기...', 'CmdOrCtrl+F', { click: () => sendMenuAction('menu:find', false) }),
            withAcc('다음 찾기', 'F3', { click: () => sendAction('findStep', 1) }),
            withAcc('이전 찾기', 'Shift+F3', { click: () => sendAction('findStep', -1) }),
            withAcc('바꾸기...', 'CmdOrCtrl+H', { click: () => sendMenuAction('menu:find', true) })
          ]
        },
        {
          label: '맞춤법 검사 (입력 중)',
          type: 'checkbox',
          checked: state.cachedSettings.spellcheckEnabled,
          click: (item) => void toggleSetting('spellcheckEnabled', item.checked)
        },
        { type: 'separator' },
        withAcc('이모지 및 기호', 'Super+.', {
          registerAccelerator: false,
          click: () => {
            try {
              app.showEmojiPanel();
            } catch {
              // Not supported on this platform
            }
          }
        })
      ]
    },
    {
      label: '문단',
      submenu: [
        withAcc('제목 1', 'CmdOrCtrl+1', { click: () => sendMenuAction('menu:format', 'heading:1') }),
        withAcc('제목 2', 'CmdOrCtrl+2', { click: () => sendMenuAction('menu:format', 'heading:2') }),
        withAcc('제목 3', 'CmdOrCtrl+3', { click: () => sendMenuAction('menu:format', 'heading:3') }),
        withAcc('제목 4', 'CmdOrCtrl+4', { click: () => sendMenuAction('menu:format', 'heading:4') }),
        withAcc('제목 5', 'CmdOrCtrl+5', { click: () => sendMenuAction('menu:format', 'heading:5') }),
        withAcc('제목 6', 'CmdOrCtrl+6', { click: () => sendMenuAction('menu:format', 'heading:6') }),
        { type: 'separator' },
        withAcc('본문', 'CmdOrCtrl+0', { click: () => sendMenuAction('menu:format', 'paragraph') }),
        { type: 'separator' },
        withAcc('제목 수준 올리기', 'CmdOrCtrl+=', { click: () => sendMenuAction('menu:format', 'heading:increase') }),
        withAcc('제목 수준 낮추기', 'CmdOrCtrl+-', { click: () => sendMenuAction('menu:format', 'heading:decrease') }),
        { type: 'separator' },
        {
          label: '표',
          submenu: [
            withAcc('표 삽입', 'CmdOrCtrl+Alt+T', { click: () => sendMenuAction('menu:format', 'table') }),
            { type: 'separator' },
            { label: '위에 행 추가', click: () => sendMenuAction('menu:format', 'table:addRowBefore') },
            withAcc('아래에 행 추가', 'CmdOrCtrl+Enter', {
              registerAccelerator: false,
              click: () => sendMenuAction('menu:format', 'table:addRowAfter')
            }),
            { label: '앞에 열 추가', click: () => sendMenuAction('menu:format', 'table:addColBefore') },
            { label: '뒤에 열 추가', click: () => sendMenuAction('menu:format', 'table:addColAfter') },
            { type: 'separator' },
            { label: '행 위로 이동', click: () => sendMenuAction('menu:format', 'table:moveRowUp') },
            { label: '행 아래로 이동', click: () => sendMenuAction('menu:format', 'table:moveRowDown') },
            { label: '열 왼쪽으로 이동', click: () => sendMenuAction('menu:format', 'table:moveColLeft') },
            { label: '열 오른쪽으로 이동', click: () => sendMenuAction('menu:format', 'table:moveColRight') },
            { type: 'separator' },
            withAcc('행 삭제', 'CmdOrCtrl+Shift+Backspace', {
              registerAccelerator: false,
              click: () => sendMenuAction('menu:format', 'table:deleteRow')
            }),
            { label: '열 삭제', click: () => sendMenuAction('menu:format', 'table:deleteCol') },
            { type: 'separator' },
            { label: '표 소스 정렬', click: () => sendMenuAction('menu:format', 'table:togglePretty') },
            { label: '표 복사 (마크다운)', click: () => sendAction('copyTable') },
            { label: '표 삭제', click: () => sendMenuAction('menu:format', 'table:deleteTable') }
          ]
        },
        withAcc('코드 펜스', 'CmdOrCtrl+Shift+K', { click: () => sendMenuAction('menu:format', 'code_block') }),
        withAcc('수식 블록', 'CmdOrCtrl+Shift+M', { click: () => sendMenuAction('menu:format', 'math_block') }),
        { label: 'HTML 블록', click: () => sendMenuAction('menu:format', 'html_block') },
        {
          label: '다이어그램',
          submenu: [
            { label: 'Mermaid 다이어그램', click: () => sendMenuAction('menu:format', 'diagram:mermaid') },
            { label: '시퀀스 다이어그램 (Sequence)', click: () => sendMenuAction('menu:format', 'diagram:sequence') },
            { label: '플로우차트 (Flowchart)', click: () => sendMenuAction('menu:format', 'diagram:flow') }
          ]
        },
        { type: 'separator' },
        withAcc('인용', 'CmdOrCtrl+Shift+Q', { click: () => sendMenuAction('menu:format', 'blockquote') }),
        {
          label: '알림 (Alert)',
          submenu: [
            { label: '노트 (NOTE)', click: () => sendMenuAction('menu:format', 'callout:NOTE') },
            { label: '팁 (TIP)', click: () => sendMenuAction('menu:format', 'callout:TIP') },
            { label: '중요 (IMPORTANT)', click: () => sendMenuAction('menu:format', 'callout:IMPORTANT') },
            { label: '경고 (WARNING)', click: () => sendMenuAction('menu:format', 'callout:WARNING') },
            { label: '주의 (CAUTION)', click: () => sendMenuAction('menu:format', 'callout:CAUTION') },
            { type: 'separator' },
            { label: '정리 카드 (SUMMARY)', click: () => sendMenuAction('menu:format', 'callout:SUMMARY') },
            { label: '필기 카드 (MEMO)', click: () => sendMenuAction('menu:format', 'callout:MEMO') },
            { label: '점검 (CHECK)', click: () => sendMenuAction('menu:format', 'callout:CHECK') },
            { label: '질문 (QUESTION)', click: () => sendMenuAction('menu:format', 'callout:QUESTION') }
          ]
        },
        { type: 'separator' },
        withAcc('순서 있는 목록', 'CmdOrCtrl+Shift+[', { click: () => sendMenuAction('menu:format', 'ordered_list') }),
        withAcc('순서 없는 목록', 'CmdOrCtrl+Shift+]', { click: () => sendMenuAction('menu:format', 'bullet_list') }),
        withAcc('작업 목록', 'CmdOrCtrl+Shift+X', { click: () => sendMenuAction('menu:format', 'task_list') }),
        {
          label: '작업 상태',
          submenu: [
            { label: '작업 상태 전환', click: () => sendAction('task', 'toggle') },
            { label: '완료로 표시', click: () => sendAction('task', 'complete') },
            { label: '미완료로 표시', click: () => sendAction('task', 'incomplete') }
          ]
        },
        {
          label: '목록 들여쓰기',
          submenu: [
            withAcc('들여쓰기', 'CmdOrCtrl+]', { click: () => sendAction('listIndent', 1) }),
            withAcc('내어쓰기', 'CmdOrCtrl+[', { click: () => sendAction('listIndent', -1) })
          ]
        },
        { type: 'separator' },
        { label: '위에 문단 삽입', click: () => sendAction('insertParagraph', 'before') },
        { label: '아래에 문단 삽입', click: () => sendAction('insertParagraph', 'after') },
        { type: 'separator' },
        {
          label: '링크 참조',
          submenu: [
            withAcc('링크 삽입 (URL)...', 'CmdOrCtrl+Alt+K', { click: () => sendAction('insertLinkByUrl') }),
            withAcc('웹 이미지 삽입 (URL)...', 'CmdOrCtrl+Alt+I', { click: () => sendAction('insertImageByUrl') })
          ]
        },
        { label: '각주', click: () => sendAction('insertFootnote') },
        { label: '수평선', click: () => sendMenuAction('menu:format', 'horizontal_rule') },
        { label: '목차 ([toc])', click: () => sendMenuAction('menu:format', 'toc') },
        { label: 'YAML 머리말', click: () => sendMenuAction('menu:format', 'front_matter') }
      ]
    },
    {
      label: '서식',
      submenu: [
        withAcc('굵게', 'CmdOrCtrl+B', { click: () => sendMenuAction('menu:format', 'strong') }),
        withAcc('기울임', 'CmdOrCtrl+I', { click: () => sendMenuAction('menu:format', 'em') }),
        withAcc('밑줄', 'CmdOrCtrl+U', { click: () => sendMenuAction('menu:format', 'underline') }),
        withAcc('코드', 'CmdOrCtrl+Shift+`', { click: () => sendMenuAction('menu:format', 'code') }),
        { type: 'separator' },
        withAcc('인라인 수식', 'CmdOrCtrl+Shift+E', { click: () => sendMenuAction('menu:format', 'inline_math') }),
        withAcc('취소선', 'Alt+Shift+5', { click: () => sendMenuAction('menu:format', 'strike') }),
        withAcc('강조 (형광펜)', 'CmdOrCtrl+Shift+H', { click: () => sendMenuAction('menu:format', 'highlight') }),
        { label: '위 첨자', click: () => sendMenuAction('menu:format', 'sup') },
        { label: '아래 첨자', click: () => sendMenuAction('menu:format', 'sub') },
        withAcc('주석', undefined, { click: () => sendAction('insertComment') }),
        { type: 'separator' },
        withAcc('하이퍼링크', 'CmdOrCtrl+K', { click: () => sendMenuAction('menu:format', 'link') }),
        { label: '이미지 삽입...', click: () => sendMenuAction('menu:insertImage') },
        { type: 'separator' },
        withAcc('서식 지우기', 'CmdOrCtrl+\\', { click: () => sendMenuAction('menu:format', 'clearFormat') })
      ]
    },
    {
      label: '보기',
      submenu: [
        {
          label: '소스 코드 모드',
          type: 'checkbox',
          checked: ui.sourceMode,
          accelerator: resolveAcc('소스 코드 모드', 'CmdOrCtrl+/'),
          click: () => sendMenuAction('menu:toggleSource')
        },
        { type: 'separator' },
        {
          label: '사이드바',
          type: 'checkbox',
          checked: ui.sidebarVisible,
          accelerator: resolveAcc('사이드바', 'CmdOrCtrl+Shift+L'),
          click: () => sendMenuAction('menu:viewAction', 'toggleSidebar')
        },
        withAcc('개요', 'CmdOrCtrl+Shift+1', { click: () => sendMenuAction('menu:viewAction', 'sidebar:outline') }),
        withAcc('문서 목록', 'CmdOrCtrl+Shift+2', {
          click: () => sendMenuAction('menu:viewAction', 'sidebar:files:list')
        }),
        withAcc('파일 트리', 'CmdOrCtrl+Shift+3', {
          click: () => sendMenuAction('menu:viewAction', 'sidebar:files:tree')
        }),
        withAcc('검색', 'CmdOrCtrl+Shift+F', { click: () => sendMenuAction('menu:viewAction', 'sidebar:search') }),
        { type: 'separator' },
        {
          label: '포커스 모드',
          type: 'checkbox',
          checked: ui.focusMode,
          accelerator: resolveAcc('포커스 모드', 'F8'),
          click: () => sendMenuAction('menu:viewAction', 'toggleFocus')
        },
        {
          label: '타자기 모드',
          type: 'checkbox',
          checked: ui.typewriterMode,
          accelerator: resolveAcc('타자기 모드', 'F9'),
          click: () => sendMenuAction('menu:viewAction', 'toggleTypewriter')
        },
        {
          label: '읽기 전용 모드',
          type: 'checkbox',
          checked: ui.readOnly,
          ...(resolveAcc('읽기 전용 모드') ? { accelerator: resolveAcc('읽기 전용 모드') } : {}),
          click: () => sendMenuAction('menu:viewAction', 'toggleReadOnly')
        },
        { type: 'separator' },
        {
          label: '상태 표시줄',
          type: 'checkbox',
          checked: ui.statusBar,
          click: (item) => void toggleSetting('showStatusBar', item.checked)
        },
        {
          label: '도구 모음',
          type: 'checkbox',
          checked: ui.toolbar,
          click: (item) => void toggleSetting('showToolbar', item.checked)
        },
        {
          label: '탭 막대',
          type: 'checkbox',
          checked: ui.tabBar,
          click: (item) => void toggleSetting('showTabBar', item.checked)
        },
        {
          label: '깔끔하게 보기',
          type: 'checkbox',
          checked: ui.cleanView,
          accelerator: resolveAcc('깔끔하게 보기', 'CmdOrCtrl+Alt+H'),
          click: () => sendMenuAction('menu:viewAction', 'toggleCleanView')
        },
        withAcc('단어 수 팝오버 토글', undefined, { click: () => sendAction('toggleWordCount') }),
        withAcc('개요 팝오버 토글', 'CmdOrCtrl+Alt+O', { click: () => sendAction('toggleOutlinePopover') }),
        { type: 'separator' },
        withAcc('열린 문서 간 전환', 'CmdOrCtrl+Tab', { click: () => sendAction('switchTab', 1) }),
        withAcc('이전 문서로 전환', 'CmdOrCtrl+Shift+Tab', { click: () => sendAction('switchTab', -1) }),
        { type: 'separator' },
        { role: 'togglefullscreen', label: '전체 화면', accelerator: resolveAcc('전체 화면', 'F11') },
        {
          label: '항상 위에',
          type: 'checkbox',
          checked: Boolean(win?.isAlwaysOnTop()),
          ...(resolveAcc('항상 위에') ? { accelerator: resolveAcc('항상 위에') } : {}),
          click: (menuItem) => getTargetWindow()?.setAlwaysOnTop(menuItem.checked)
        },
        { type: 'separator' },
        { role: 'resetZoom', label: '실제 크기', accelerator: 'CmdOrCtrl+Shift+0' },
        { role: 'zoomIn', label: '확대', accelerator: 'CmdOrCtrl+Shift+=' },
        { role: 'zoomOut', label: '축소', accelerator: 'CmdOrCtrl+Shift+-' },
        { type: 'separator' },
        { role: 'toggleDevTools', label: '개발자 도구 토글', accelerator: 'Shift+F12' }
      ]
    },
    {
      label: '테마',
      submenu: [
        // Label = Korean THEME_LABELS entry (stable shortcut id); shown as themeLabel(id)
        ...builtinThemes.map(([id, label]) =>
          withDisplay(
            {
              label,
              type: 'radio' as const,
              checked: !state.cachedSettings.customTheme && state.cachedSettings.theme === id,
              click: () => sendMenuAction('menu:setTheme', id)
            },
            themeLabel(id)
          )
        ),
        ...(userThemes.length > 0 ? [{ type: 'separator' as const }] : []),
        // Label keeps the Korean "(사용자 테마)" form as the shortcut id; shown translated
        ...userThemes.map((name) =>
          withDisplay(
            {
              label: `${name} (사용자 테마)`,
              type: 'radio' as const,
              checked: state.cachedSettings.customTheme === name,
              click: () => sendAction('setCustomTheme', name)
            },
            t('theme.userTheme', { name })
          )
        ),
        { type: 'separator' },
        {
          label: '테마 폴더 열기',
          click: async () => {
            const dir = await ensureThemesDir();
            void shell.openPath(dir);
          }
        },
        {
          label: '테마 목록 새로고침',
          click: async () => {
            await refreshUserThemes();
            buildMenu();
          }
        }
      ]
    },
    {
      label: '도움말',
      submenu: [
        ...helpGuideItems,
        { type: 'separator' },
        { label: '변경 내역 (Change Log)', click: () => void openBundledDoc('CHANGELOG.md', t('help.changelogTitle')) },
        { label: 'exe 빌드 안내', click: () => void openBundledDoc('docs/BUILD.md', t('help.buildTitle')) },
        { type: 'separator' },
        withAcc('단축키 설정...', undefined, { click: () => sendAction('openSettingsPane', 'shortcuts') }),
        withAcc('환경설정 열기...', undefined, { click: () => sendMenuAction('menu:openSettings') }),
        {
          label: '설정 파일 위치 열기 (conf.user.json)',
          click: () => shell.showItemInFolder(getSettingsPath())
        },
        { type: 'separator' },
        { label: '업데이트 확인...', click: () => void checkForUpdatesInteractive() },
        { label: '정보', click: () => showAboutDialog() }
      ]
    }
  ];

  state.shortcutCatalog = [];
  applyCustomAccelerators(template, []);
  translateMenuLabels(template);
  try {
    // macOS takes the first menu as the app menu (named after the app); without this item
    // the "파일" menu would turn into it.
    const finalTemplate: Electron.MenuItemConstructorOptions[] =
      process.platform === 'darwin' ? [{ role: 'appMenu' }, ...template] : template;
    Menu.setApplicationMenu(Menu.buildFromTemplate(finalTemplate));
  } catch (err) {
    // A malformed accelerator in conf.user.json must never leave the app without a menu
    console.error('[menu] invalid custom shortcut, falling back to defaults:', err);
    const saved = state.cachedSettings.keyBinding;
    state.cachedSettings = { ...state.cachedSettings, keyBinding: {} };
    try {
      buildMenu();
    } finally {
      state.cachedSettings = { ...state.cachedSettings, keyBinding: saved };
    }
  }
}
