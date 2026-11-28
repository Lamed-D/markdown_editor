/**
 * @fileoverview Context-menu definitions for the WYSIWYG editor and the source-code editor.
 * Pure functions: (context) → menu entries, so they can be unit-tested without Electron.
 * Layout: situational group (spelling / link / image) → edit icon row → Copy/Paste As ▸ →
 * code tools → format grid → indent row → Table ▸ / Paragraph ▸ / Insert ▸ → delete block → web search.
 */

import type { ContextMenuPayload } from '../../preload/index';
import type { EditorContextInfo } from '../editor/createEditor';
import { icons, item, sep, submenu, type MenuEntry } from '../ui/menu';

export interface EditorMenuActions {
  native: (cmd: 'cut' | 'copy' | 'paste' | 'delete' | 'selectAll') => void;
  format: (cmd: string) => void;
  action: (name: string, arg?: unknown) => void;
  replaceMisspelling: (word: string) => void;
  addWord: (word: string) => void;
  openLink: (href: string) => void;
  copyText: (text: string) => void;
  copyImage: () => void;
  revealImage: (src: string) => void;
  setImageZoom: (pos: number, zoom: string | null) => void;
  setImageSyntax: (pos: number, useHtml: boolean) => void;
  deleteImage: (pos: number) => void;
  deleteBlock: (pos: number) => void;
  setColumnAlign: (align: 'left' | 'center' | 'right' | null) => void;
  insertImage: () => void;
  searchWeb: (text: string) => void;
  uploadImage: (pos: number, src: string) => void;
  copyImageToFolder: (pos: number, src: string) => void;
  moveImage: (pos: number, src: string) => void;
  saveImageAs: (src: string) => void;
  /** Copies the clicked diagram / math as a PNG image. */
  copyGraphic: () => void;
  /** Saves the clicked diagram / math as PNG or SVG. */
  saveGraphic: () => void;
}

export interface EditorMenuContext {
  info: EditorContextInfo;
  payload: Pick<ContextMenuPayload, 'selectionText' | 'misspelledWord' | 'dictionarySuggestions' | 'linkURL'>;
  actions: EditorMenuActions;
  /** Rendered diagram / math under the pointer (enables copy as image / save as). */
  graphic?: 'diagram' | 'math' | null;
  /** Current accelerator for a menu label (user overrides included), for display. */
  shortcut: (label: string) => string | undefined;
}

export const IMAGE_ZOOM_STEPS = ['25%', '33%', '50%', '67%', '80%', '100%', '150%', '200%'];

const isWebUrl = (href: string) => /^(https?:|mailto:)/i.test(href);
const truncate = (text: string, n: number) => (text.length > n ? `${text.slice(0, n)}…` : text);

/** Image path as written in Markdown (the app serves local files via `mdlocal://…?path=`). */
export function displayImagePath(src: string): string {
  const m = /[?&]path=([^&]+)/.exec(src);
  return m ? decodeURIComponent(m[1]) : src;
}

function spellingGroup(ctx: EditorMenuContext): MenuEntry[] {
  const { misspelledWord, dictionarySuggestions } = ctx.payload;
  if (!misspelledWord) return [];
  const out: MenuEntry[] = dictionarySuggestions.length
    ? dictionarySuggestions.slice(0, 6).map((w) => item(w, () => ctx.actions.replaceMisspelling(w)))
    : [item('(추천 단어 없음)', () => undefined, { disabled: true })];
  out.push(item(`"${truncate(misspelledWord, 20)}" 사전에 추가`, () => ctx.actions.addWord(misspelledWord)), sep());
  return out;
}

function linkGroup(ctx: EditorMenuContext): MenuEntry[] {
  const href = ctx.info.linkHref || ctx.payload.linkURL;
  if (!href || ctx.info.image) return [];
  return [
    item('링크 열기', () => ctx.actions.openLink(href), { shortcut: 'Ctrl+클릭', disabled: !isWebUrl(href) && !href.startsWith('#') }),
    item('링크 주소 복사', () => ctx.actions.copyText(href)),
    sep()
  ];
}

function imageGroup(ctx: EditorMenuContext): MenuEntry[] {
  const img = ctx.info.image;
  if (!img) return [];
  const { actions } = ctx;
  const ro = ctx.info.readOnly;
  const currentZoom = img.zoom ?? '100%';
  return [
    item('이미지 위치 열기', () => actions.revealImage(img.src), { disabled: isWebUrl(img.src) }),
    item('이미지 복사', () => actions.copyImage()),
    item('이미지 경로 복사', () => actions.copyText(displayImagePath(img.src))),
    item('다른 이름으로 이미지 저장...', () => actions.saveImageAs(img.src)),
    sep(),
    item('이미지 폴더로 복사', () => actions.copyImageToFolder(img.pos, img.src), { disabled: ro || isWebUrl(img.src) }),
    item('이미지 이동 / 이름 바꾸기...', () => actions.moveImage(img.pos, img.src), { disabled: ro || isWebUrl(img.src) }),
    item('이미지 업로드', () => actions.uploadImage(img.pos, img.src), { disabled: ro || isWebUrl(img.src) }),
    sep(),
    submenu(
      '이미지 확대/축소',
      IMAGE_ZOOM_STEPS.map((z) =>
        item(z, () => actions.setImageZoom(img.pos, z === '100%' ? null : z), { checked: currentZoom === z })
      ),
      { disabled: ro }
    ),
    submenu(
      '이미지 구문 전환',
      [
        item('Markdown  ![](…)', () => actions.setImageSyntax(img.pos, false), { checked: !img.useHtml }),
        item('HTML  <img>', () => actions.setImageSyntax(img.pos, true), { checked: img.useHtml })
      ],
      { disabled: ro }
    ),
    item('이미지 삭제', () => actions.deleteImage(img.pos), { disabled: ro, danger: true }),
    sep()
  ];
}

function graphicGroup(ctx: EditorMenuContext): MenuEntry[] {
  if (!ctx.graphic) return [];
  const what = ctx.graphic === 'diagram' ? '다이어그램' : '수식';
  return [
    item(`${what}을 이미지로 복사`, () => ctx.actions.copyGraphic()),
    item(`다른 이름으로 ${what} 저장 (PNG / SVG)...`, () => ctx.actions.saveGraphic()),
    sep()
  ];
}

function copyPasteAsMenu(ctx: EditorMenuContext): MenuEntry {
  const { info, actions, shortcut } = ctx;
  const entries: MenuEntry[] = [
    item('마크다운으로 복사', () => actions.action('copyAsMarkdown'), { shortcut: shortcut('마크다운으로 복사') }),
    item('HTML 코드로 복사', () => actions.action('copyAsHtml')),
    item('테마 스타일 없이 복사', () => actions.action('copyNoTheme')),
    item('일반 텍스트로 복사', () => actions.action('copyAsPlain')),
    item('MS Word로 복사', () => actions.action('copyToWord'))
  ];
  if (info.inMath) {
    entries.push(sep(), item('MathML로 복사', () => actions.action('copyMathML')), item('TeX로 복사', () => actions.action('copyTeX')));
  }
  if (ctx.graphic) {
    entries.push(sep(), item('이미지로 복사', () => actions.copyGraphic()));
  }
  entries.push(
    sep(),
    item('일반 텍스트로 붙여넣기', () => actions.action('pastePlain'), {
      shortcut: shortcut('일반 텍스트로 붙여넣기'),
      disabled: info.readOnly
    })
  );
  return submenu('다음으로 복사/붙여넣기', entries);
}

function tableMenu(ctx: EditorMenuContext): MenuEntry[] {
  if (!ctx.info.inTable) return [];
  const f = ctx.actions.format;
  const ro = ctx.info.readOnly;
  return [
    submenu(
      '표',
      [
        item('위에 행 삽입', () => f('table:addRowBefore')),
        item('아래에 행 삽입', () => f('table:addRowAfter'), { shortcut: ctx.shortcut('아래에 행 추가') }),
        item('왼쪽에 열 삽입', () => f('table:addColBefore')),
        item('오른쪽에 열 삽입', () => f('table:addColAfter')),
        sep(),
        item('행 위로 이동', () => f('table:moveRowUp'), { shortcut: 'Alt+↑' }),
        item('행 아래로 이동', () => f('table:moveRowDown'), { shortcut: 'Alt+↓' }),
        item('열 왼쪽으로 이동', () => f('table:moveColLeft'), { shortcut: 'Alt+←' }),
        item('열 오른쪽으로 이동', () => f('table:moveColRight'), { shortcut: 'Alt+→' }),
        sep(),
        item('왼쪽 정렬', () => ctx.actions.setColumnAlign('left')),
        item('가운데 정렬', () => ctx.actions.setColumnAlign('center')),
        item('오른쪽 정렬', () => ctx.actions.setColumnAlign('right')),
        sep(),
        item('행 삭제', () => f('table:deleteRow'), { shortcut: ctx.shortcut('행 삭제') }),
        item('열 삭제', () => f('table:deleteCol')),
        sep(),
        item('표 소스 정렬', () => f('table:togglePretty'), { checked: ctx.info.tablePretty }),
        item('표 복사 (마크다운)', () => ctx.actions.action('copyTable')),
        item('표 삭제', () => f('table:deleteTable'), { danger: true })
      ],
      { disabled: ro }
    )
  ];
}

function paragraphMenu(ctx: EditorMenuContext): MenuEntry {
  const { info, actions, shortcut } = ctx;
  const levels = [1, 2, 3, 4, 5, 6].map((n) =>
    item(`제목 ${n}`, () => actions.format(`heading:${n}`), {
      shortcut: shortcut(`제목 ${n}`),
      checked: info.blockType === 'heading' && info.headingLevel === n
    })
  );
  return submenu(
    '문단',
    [
      ...levels,
      sep(),
      item('본문', () => actions.format('paragraph'), {
        shortcut: shortcut('본문'),
        checked: info.blockType === 'paragraph'
      }),
      sep(),
      item('제목 수준 올리기', () => actions.format('heading:increase'), { shortcut: shortcut('제목 수준 올리기') }),
      item('제목 수준 낮추기', () => actions.format('heading:decrease'), { shortcut: shortcut('제목 수준 낮추기') })
    ],
    { disabled: info.readOnly || info.inCodeBlock || info.inTable }
  );
}

function insertMenu(ctx: EditorMenuContext): MenuEntry {
  const { actions, shortcut, info } = ctx;
  const f = actions.format;
  return submenu(
    '삽입',
    [
      item('이미지', () => actions.insertImage(), { shortcut: shortcut('로컬 이미지 삽입...') }),
      sep(),
      item('표', () => f('table'), { shortcut: shortcut('표 삽입') }),
      item('코드 펜스', () => f('code_block'), { shortcut: shortcut('코드 펜스') }),
      item('수식 블록', () => f('math_block'), { shortcut: shortcut('수식 블록') }),
      submenu('다이어그램', [
        item('mermaid', () => f('diagram:mermaid')),
        item('시퀀스 (sequence)', () => f('diagram:sequence')),
        item('순서도 (flowchart)', () => f('diagram:flow'))
      ]),
      submenu('알림', [
        item('노트 (NOTE)', () => f('callout:NOTE')),
        item('팁 (TIP)', () => f('callout:TIP')),
        item('중요 (IMPORTANT)', () => f('callout:IMPORTANT')),
        item('경고 (WARNING)', () => f('callout:WARNING')),
        item('주의 (CAUTION)', () => f('callout:CAUTION'))
      ]),
      sep(),
      item('각주', () => actions.action('insertFootnote')),
      item('수평선', () => f('horizontal_rule')),
      item('목차', () => f('toc')),
      item('YAML 머리말', () => f('front_matter')),
      sep(),
      item('위에 문단 삽입', () => actions.action('insertParagraph', 'before')),
      item('아래에 문단 삽입', () => actions.action('insertParagraph', 'after'))
    ],
    { disabled: info.readOnly }
  );
}

/** Builds the WYSIWYG editor context menu. */
export function buildEditorMenu(ctx: EditorMenuContext): MenuEntry[] {
  const { info, actions, shortcut } = ctx;
  const sel = info.hasSelection;
  const ro = info.readOnly;
  const has = (mark: string) => info.marks.includes(mark);
  const entries: MenuEntry[] = [...spellingGroup(ctx), ...linkGroup(ctx), ...imageGroup(ctx), ...graphicGroup(ctx)];

  entries.push(
    icons([
      { icon: 'cut', label: '잘라내기', shortcut: 'Ctrl+X', disabled: !sel || ro, run: () => actions.native('cut') },
      { icon: 'copy', label: '복사', shortcut: 'Ctrl+C', disabled: !sel, run: () => actions.native('copy') },
      { icon: 'paste', label: '붙여넣기', shortcut: 'Ctrl+V', disabled: ro, run: () => actions.native('paste') },
      { icon: 'trash', label: '선택 영역 삭제', disabled: !sel || ro, run: () => actions.native('delete') }
    ]),
    copyPasteAsMenu(ctx)
  );

  if (info.inCodeBlock) {
    entries.push(
      sep(),
      item('코드 내용 복사', () => actions.action('copyCodeContent'), { shortcut: shortcut('코드 내용 복사') }),
      item('선택 영역 자동 들여쓰기', () => actions.action('codeIndent', 'selection'), { disabled: ro }),
      item('전체 코드 자동 들여쓰기', () => actions.action('codeIndent', 'all'), { disabled: ro })
    );
  }

  if (!ro) {
    const inline = info.inCodeBlock
      ? []
      : [
          { icon: 'bold' as const, label: '굵게', shortcut: shortcut('굵게'), active: has('strong'), run: () => actions.format('strong') },
          { icon: 'italic' as const, label: '기울임', shortcut: shortcut('기울임'), active: has('em'), run: () => actions.format('em') },
          { icon: 'code' as const, label: '인라인 코드', shortcut: shortcut('코드'), active: has('code'), run: () => actions.format('code') },
          { icon: 'link' as const, label: '하이퍼링크', shortcut: shortcut('하이퍼링크'), active: has('link'), run: () => actions.format('link') }
        ];
    const blocks = info.inCodeBlock || info.inTable
      ? []
      : [
          { icon: 'quote' as const, label: '인용', shortcut: shortcut('인용'), active: info.inQuote, run: () => actions.format('blockquote') },
          {
            icon: 'orderedList' as const,
            label: '순서 있는 목록',
            shortcut: shortcut('순서 있는 목록'),
            active: info.listType === 'ordered_list',
            run: () => actions.format('ordered_list')
          },
          {
            icon: 'bulletList' as const,
            label: '순서 없는 목록',
            shortcut: shortcut('순서 없는 목록'),
            active: info.listType === 'bullet_list',
            run: () => actions.format('bullet_list')
          },
          {
            icon: 'taskList' as const,
            label: '작업 목록',
            shortcut: shortcut('작업 목록'),
            active: info.listType === 'task_list',
            run: () => actions.format('task_list')
          }
        ];
    entries.push(sep(), icons([...inline, ...blocks], 4));
    if (info.inList) {
      entries.push(
        icons([
          { icon: 'outdent', label: '내어쓰기', shortcut: shortcut('내어쓰기') ?? 'Shift+Tab', run: () => actions.action('listIndent', -1) },
          { icon: 'indent', label: '들여쓰기', shortcut: shortcut('들여쓰기') ?? 'Tab', run: () => actions.action('listIndent', 1) }
        ])
      );
    }
    if (info.listType === 'task_list') {
      entries.push(item('작업 완료 토글', () => actions.action('task', 'toggle')));
    }
  }

  entries.push(sep(), ...tableMenu(ctx), paragraphMenu(ctx), insertMenu(ctx));

  if (info.outerBlock && !ro) {
    const block = info.outerBlock;
    entries.push(sep(), item(`${block.label} 삭제`, () => actions.deleteBlock(block.pos), { danger: true }));
  }

  const selected = ctx.payload.selectionText.trim();
  if (selected) {
    entries.push(sep(), item(`Google에서 "${truncate(selected, 18)}" 검색`, () => actions.searchWeb(selected)));
  }
  return entries;
}

export interface SourceMenuContext {
  hasSelection: boolean;
  readOnly: boolean;
  payload: Pick<ContextMenuPayload, 'selectionText' | 'misspelledWord' | 'dictionarySuggestions'>;
  actions: Pick<EditorMenuActions, 'native' | 'action' | 'replaceMisspelling' | 'addWord' | 'searchWeb'> & {
    exitSource: () => void;
  };
  shortcut: (label: string) => string | undefined;
}

/** Builds the (smaller) source-code mode context menu. */
export function buildSourceMenu(ctx: SourceMenuContext): MenuEntry[] {
  const { actions } = ctx;
  const entries: MenuEntry[] = [];
  const { misspelledWord, dictionarySuggestions } = ctx.payload;
  if (misspelledWord) {
    entries.push(
      ...(dictionarySuggestions.length
        ? dictionarySuggestions.slice(0, 6).map((w) => item(w, () => actions.replaceMisspelling(w)))
        : [item('(추천 단어 없음)', () => undefined, { disabled: true })]),
      item(`"${truncate(misspelledWord, 20)}" 사전에 추가`, () => actions.addWord(misspelledWord)),
      sep()
    );
  }
  entries.push(
    icons([
      { icon: 'cut', label: '잘라내기', shortcut: 'Ctrl+X', disabled: !ctx.hasSelection || ctx.readOnly, run: () => actions.native('cut') },
      { icon: 'copy', label: '복사', shortcut: 'Ctrl+C', disabled: !ctx.hasSelection, run: () => actions.native('copy') },
      { icon: 'paste', label: '붙여넣기', shortcut: 'Ctrl+V', disabled: ctx.readOnly, run: () => actions.native('paste') },
      { icon: 'trash', label: '선택 영역 삭제', disabled: !ctx.hasSelection || ctx.readOnly, run: () => actions.native('delete') }
    ]),
    item('일반 텍스트로 붙여넣기', () => actions.action('pastePlain'), {
      shortcut: ctx.shortcut('일반 텍스트로 붙여넣기'),
      disabled: ctx.readOnly
    }),
    item('전체 선택', () => actions.native('selectAll'), { shortcut: 'Ctrl+A' }),
    sep(),
    item('소스 코드 모드 종료', () => actions.exitSource(), { shortcut: 'Ctrl+/' })
  );
  const selected = ctx.payload.selectionText.trim();
  if (selected) entries.push(sep(), item(`Google에서 "${truncate(selected, 18)}" 검색`, () => actions.searchWeb(selected)));
  return entries;
}
