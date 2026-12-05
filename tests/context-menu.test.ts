import { afterEach, describe, expect, it, vi } from 'vitest';
import { TextSelection } from '../src/core/editor';
import {
  buildEditorMenu,
  buildSourceMenu,
  buildViewMenu,
  displayImagePath,
  type EditorMenuActions,
  type EditorMenuContext
} from '../src/renderer/contextMenus/editorMenu';
import { buildOutlineMenu, buildSidebarMenu, buildTabMenu } from '../src/renderer/contextMenus/workspaceMenus';
import {
  createMarkdownEditor,
  type EditorContextInfo,
  type MarkdownEditorController
} from '../src/renderer/editor/createEditor';
import {
  closeMenu,
  isMenuOpen,
  normalizeEntries,
  openMenu,
  item,
  sep,
  submenu,
  type MenuEntry
} from '../src/renderer/ui/menu';

const editors: MarkdownEditorController[] = [];

function makeEditor(md: string): MarkdownEditorController {
  const mount = document.createElement('div');
  document.body.appendChild(mount);
  const editor = createMarkdownEditor(mount, md, { enableTableToolbar: false });
  editors.push(editor);
  return editor;
}

function placeCursor(editor: MarkdownEditorController, text: string, offsetInText = 0): void {
  let found = -1;
  editor.view.state.doc.descendants((node, pos) => {
    if (found !== -1) return false;
    if (node.isText && node.text?.includes(text)) {
      found = pos + node.text.indexOf(text) + offsetInText;
      return false;
    }
    return true;
  });
  if (found === -1) throw new Error(`text not found: ${text}`);
  editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, found)));
}

afterEach(() => {
  closeMenu();
  while (editors.length) editors.pop()?.destroy();
  document.body.innerHTML = '';
});

const baseInfo = (over: Partial<EditorContextInfo> = {}): EditorContextInfo => ({
  readOnly: false,
  hasSelection: false,
  marks: [],
  blockType: 'paragraph',
  headingLevel: 0,
  inTable: false,
  tablePretty: false,
  inCodeBlock: false,
  inMath: false,
  inList: false,
  listType: null,
  inQuote: false,
  outerBlock: null,
  image: null,
  linkHref: null,
  ...over
});

function makeActions(): EditorMenuActions {
  return {
    native: vi.fn(),
    format: vi.fn(),
    action: vi.fn(),
    replaceMisspelling: vi.fn(),
    addWord: vi.fn(),
    openLink: vi.fn(),
    copyText: vi.fn(),
    copyImage: vi.fn(),
    revealImage: vi.fn(),
    setImageZoom: vi.fn(),
    setImageSyntax: vi.fn(),
    setImageAlign: vi.fn(),
    deleteImage: vi.fn(),
    deleteBlock: vi.fn(),
    setColumnAlign: vi.fn(),
    insertImage: vi.fn(),
    searchWeb: vi.fn(),
    uploadImage: vi.fn(),
    copyImageToFolder: vi.fn(),
    moveImage: vi.fn(),
    saveImageAs: vi.fn(),
    copyGraphic: vi.fn(),
    saveGraphic: vi.fn()
  };
}

function ctx(
  info: Partial<EditorContextInfo> = {},
  payload: Partial<EditorMenuContext['payload']> = {}
): EditorMenuContext {
  return {
    info: baseInfo(info),
    payload: { selectionText: '', misspelledWord: '', dictionarySuggestions: [], linkURL: '', ...payload },
    actions: makeActions(),
    shortcut: (label) => (label === '굵게' ? 'Ctrl+B' : undefined)
  };
}

/** Flattens labels of items / submenus (recursively) and icon buttons. */
function labels(entries: MenuEntry[]): string[] {
  const out: string[] = [];
  for (const e of entries) {
    if (e.type === 'item') out.push(e.label);
    else if (e.type === 'submenu') out.push(`${e.label} ▸`, ...labels(e.items));
    else if (e.type === 'icons') out.push(...e.buttons.map((b) => `[${b.label}]`));
  }
  return out;
}

function findItem(entries: MenuEntry[], label: string): MenuEntry | undefined {
  for (const e of entries) {
    if ((e.type === 'item' || e.type === 'submenu') && e.label === label) return e;
    if (e.type === 'submenu') {
      const hit = findItem(e.items, label);
      if (hit) return hit;
    }
  }
  return undefined;
}

describe('editor context menu definition', () => {
  it('never offers Inspect Element and shows the core edit layout', () => {
    const l = labels(buildEditorMenu(ctx()));
    expect(l.some((x) => x.includes('요소 검사') || x.includes('Inspect'))).toBe(false);
    expect(l).toEqual(
      expect.arrayContaining([
        '[잘라내기]',
        '[복사]',
        '[붙여넣기]',
        '[굵게]',
        '[작업 목록]',
        '문단 ▸',
        '삽입 ▸',
        '다음으로 복사/붙여넣기 ▸'
      ])
    );
    expect(l).not.toContain('표 ▸');
  });

  it('disables cut/copy/delete without a selection and enables them with one', () => {
    const row = (sel: boolean) => {
      const e = buildEditorMenu(ctx({ hasSelection: sel })).find((x) => x.type === 'icons');
      return e && e.type === 'icons' ? e.buttons : [];
    };
    expect(
      row(false)
        .filter((b) => b.disabled)
        .map((b) => b.label)
    ).toEqual(['잘라내기', '복사', '선택 영역 삭제']);
    expect(row(true).every((b) => !b.disabled)).toBe(true);
  });

  it('marks active formats and the current heading level', () => {
    const entries = buildEditorMenu(ctx({ marks: ['strong'], blockType: 'heading', headingLevel: 2 }));
    const grid = entries.filter((e) => e.type === 'icons')[1];
    expect(grid.type === 'icons' && grid.buttons.find((b) => b.label === '굵게')?.active).toBe(true);
    expect(grid.type === 'icons' && grid.buttons.find((b) => b.label === '굵게')?.shortcut).toBe('Ctrl+B');
    const h2 = findItem(entries, '제목 2');
    expect(h2?.type === 'item' && h2.checked).toBe(true);
  });

  it('adds table, code, list and delete-block items by context', () => {
    expect(labels(buildEditorMenu(ctx({ inTable: true })))).toEqual(
      expect.arrayContaining(['표 ▸', '아래에 행 삽입', '가운데 정렬', '표 삭제'])
    );
    const code = labels(
      buildEditorMenu(ctx({ inCodeBlock: true, outerBlock: { name: 'code_block', label: '코드 블록', pos: 0 } }))
    );
    expect(code).toEqual(expect.arrayContaining(['코드 내용 복사', '전체 코드 자동 들여쓰기', '코드 블록 삭제']));
    expect(code).not.toContain('[굵게]');
    expect(labels(buildEditorMenu(ctx({ inList: true, listType: 'bullet_list' })))).toEqual(
      expect.arrayContaining(['[내어쓰기]', '[들여쓰기]'])
    );
  });

  it('puts spelling suggestions, link and image groups first', () => {
    const c = ctx({}, { misspelledWord: 'teh', dictionarySuggestions: ['the', 'ten'] });
    const entries = buildEditorMenu(c);
    expect(labels(entries).slice(0, 3)).toEqual(['the', 'ten', '"teh" 사전에 추가']);
    const first = entries[0];
    if (first.type === 'item') first.run();
    expect(c.actions.replaceMisspelling).toHaveBeenCalledWith('the');

    expect(labels(buildEditorMenu(ctx({ linkHref: 'https://example.com' })))[0]).toBe('링크 열기');

    const img = labels(
      buildEditorMenu(ctx({ image: { pos: 3, src: 'a.png', zoom: '50%', useHtml: true, align: null } }))
    );
    expect(img).toEqual(
      expect.arrayContaining(['이미지 위치 열기', '이미지 확대/축소 ▸', '50%', '이미지 구문 전환 ▸', '이미지 삭제'])
    );
  });

  it('hides editing entries in read-only mode', () => {
    const l = labels(buildEditorMenu(ctx({ readOnly: true, outerBlock: { name: 'table', label: '표', pos: 0 } })));
    expect(l).not.toContain('[굵게]');
    expect(l).not.toContain('표 삭제');
  });

  it('offers a web search only with selected text', () => {
    expect(labels(buildEditorMenu(ctx())).some((x) => x.startsWith('Google'))).toBe(false);
    expect(labels(buildEditorMenu(ctx({ hasSelection: true }, { selectionText: '마크다운' })))).toContain(
      'Google에서 "마크다운" 검색'
    );
  });

  it('decodes app-local image URLs to file paths', () => {
    expect(displayImagePath('mdlocal://local/?path=C%3A%5Cimg%5Ca.png')).toBe('C:\\img\\a.png');
    expect(displayImagePath('https://x/y.png')).toBe('https://x/y.png');
  });

  it('builds a compact source-mode menu', () => {
    const l = labels(
      buildSourceMenu({
        hasSelection: false,
        readOnly: false,
        payload: { selectionText: '', misspelledWord: '', dictionarySuggestions: [] },
        actions: {
          native: vi.fn(),
          action: vi.fn(),
          replaceMisspelling: vi.fn(),
          addWord: vi.fn(),
          searchWeb: vi.fn(),
          exitSource: vi.fn()
        },
        shortcut: () => undefined
      })
    );
    expect(l).toEqual([
      '[잘라내기]',
      '[복사]',
      '[붙여넣기]',
      '[선택 영역 삭제]',
      '일반 텍스트로 붙여넣기',
      '전체 선택',
      '소스 코드 모드 종료'
    ]);
  });
});

describe('workspace context menus', () => {
  const sidebarActions = () => ({
    open: vi.fn(),
    openInNewWindow: vi.fn(),
    newFile: vi.fn(),
    newFolder: vi.fn(),
    rename: vi.fn(),
    duplicate: vi.fn(),
    trash: vi.fn(),
    properties: vi.fn(),
    copyPath: vi.fn(),
    reveal: vi.fn(),
    search: vi.fn(),
    refresh: vi.fn(),
    openFolder: vi.fn(),
    setViewMode: vi.fn()
  });

  it('sidebar: file, folder and blank-area variants', () => {
    const actions = sidebarActions();
    const file = buildSidebarMenu({
      target: { kind: 'file', path: 'C:\\a\\b.md' },
      folderRoot: 'C:\\a',
      viewMode: 'list',
      actions
    });
    expect(labels(file)).toEqual(
      expect.arrayContaining([
        '열기',
        '새 창에서 열기',
        '이름 바꾸기...',
        '복제',
        '삭제',
        '파일 경로 복사',
        '파일 위치 열기'
      ])
    );
    const del = findItem(file, '삭제');
    if (del?.type === 'item') del.run();
    expect(actions.trash).toHaveBeenCalledWith('C:\\a\\b.md');

    const dir = labels(
      buildSidebarMenu({ target: { kind: 'dir', path: 'C:\\a\\sub' }, folderRoot: 'C:\\a', viewMode: 'tree', actions })
    );
    expect(dir).toEqual(expect.arrayContaining(['새 파일...', '새 폴더...', '탐색기에서 열기']));
    expect(dir).not.toContain('복제');

    const blank = buildSidebarMenu({ target: { kind: 'blank' }, folderRoot: 'C:\\a', viewMode: 'list', actions });
    const listView = findItem(blank, '문서 목록으로 보기 (리스트뷰)');
    expect(listView?.type === 'item' && listView.checked).toBe(true);
    expect(labels(blank)).toEqual(expect.arrayContaining(['새 파일...', '새 폴더...', '검색', '폴더 새로고침']));

    expect(
      labels(buildSidebarMenu({ target: { kind: 'blank' }, folderRoot: null, viewMode: 'list', actions }))[0]
    ).toBe('폴더 열기...');
  });

  it('outline and tab menus', () => {
    const outline = labels(
      buildOutlineMenu({
        heading: { pos: 5, text: '소개' },
        hasHeadings: true,
        readOnly: false,
        actions: {
          jump: vi.fn(),
          copyText: vi.fn(),
          copyOutline: vi.fn(),
          insertToc: vi.fn(),
          showFiles: vi.fn(),
          togglePopover: vi.fn()
        }
      })
    );
    expect(outline[0]).toBe('이 제목으로 이동');

    const tabActions = {
      close: vi.fn(),
      closeOthers: vi.fn(),
      closeRight: vi.fn(),
      copyPath: vi.fn(),
      reveal: vi.fn(),
      rename: vi.fn(),
      saveAs: vi.fn(),
      newTab: vi.fn(),
      reopenClosed: vi.fn()
    };
    const single = buildTabMenu({
      tab: { id: 't1', filePath: null, title: 'x' },
      tabCount: 1,
      canReopenClosed: false,
      actions: tabActions
    });
    const close = findItem(single, '탭 닫기');
    expect(close?.type === 'item' && close.disabled).toBe(true);
    expect(labels(single)).not.toContain('파일 경로 복사');
    const withFile = labels(
      buildTabMenu({
        tab: { id: 't1', filePath: 'C:\\a.md', title: 'a.md' },
        tabCount: 2,
        canReopenClosed: true,
        actions: tabActions
      })
    );
    expect(withFile).toContain('파일 경로 복사');
  });
});

describe('menu component', () => {
  it('normalizes separators and drops empty submenus', () => {
    const out = normalizeEntries([
      sep(),
      item('a', () => undefined),
      sep(),
      sep(),
      submenu('empty', [sep()]),
      item('b', () => undefined),
      sep()
    ]);
    expect(out.map((e) => (e.type === 'item' ? e.label : e.type))).toEqual(['a', 'separator', 'b']);
  });

  it('renders, runs an item, and closes on outside mousedown / Escape', async () => {
    const run = vi.fn();
    const el = openMenu(
      [item('실행', run, { shortcut: 'Ctrl+R' }), item('비활성', vi.fn(), { disabled: true })],
      10,
      10
    );
    expect(el).not.toBeNull();
    expect(isMenuOpen()).toBe(true);
    const rows = el!.querySelectorAll('.ctx-item');
    expect(rows[0].textContent).toContain('Ctrl+R');
    expect(rows[1].classList.contains('is-disabled')).toBe(true);
    (rows[0] as HTMLElement).click();
    await Promise.resolve();
    await Promise.resolve();
    expect(run).toHaveBeenCalledTimes(1);
    expect(isMenuOpen()).toBe(false);

    openMenu([item('x', vi.fn())], 0, 0);
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(isMenuOpen()).toBe(false);

    openMenu([item('x', vi.fn())], 0, 0);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(isMenuOpen()).toBe(false);
  });

  it('supports keyboard navigation into submenus', async () => {
    const run = vi.fn();
    openMenu([item('a', vi.fn()), submenu('sub', [item('inner', run)])], 0, 0);
    const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    key('ArrowDown');
    key('ArrowDown');
    key('ArrowRight');
    expect(document.querySelectorAll('.ctx-menu').length).toBe(2);
    key('Enter');
    await Promise.resolve();
    await Promise.resolve();
    expect(run).toHaveBeenCalled();
  });

  it('opens nothing for an empty entry list', () => {
    expect(openMenu([sep()], 0, 0)).toBeNull();
    expect(isMenuOpen()).toBe(false);
  });
});

describe('editor context info and block operations', () => {
  it('reports headings, marks, lists and tables at the caret', () => {
    const editor = makeEditor('## 제목\n\n**굵은** 글\n\n- 항목\n\n| a | b |\n| - | - |\n| 1 | 2 |\n');
    placeCursor(editor, '제목', 1);
    expect(editor.getContextInfo()).toMatchObject({ blockType: 'heading', headingLevel: 2, inTable: false });

    placeCursor(editor, '굵은', 1);
    expect(editor.getContextInfo().marks).toContain('strong');

    placeCursor(editor, '항목', 1);
    expect(editor.getContextInfo()).toMatchObject({
      inList: true,
      listType: 'bullet_list',
      outerBlock: { name: 'bullet_list' }
    });

    placeCursor(editor, '1');
    const info = editor.getContextInfo();
    expect(info.inTable).toBe(true);
    expect(info.outerBlock?.name).toBe('table');
  });

  it('deletes the outer block and edits image attributes', () => {
    const editor = makeEditor('> 인용문\n\n뒤 문단\n\n![alt](a.png)\n');
    placeCursor(editor, '인용문');
    const block = editor.getContextInfo().outerBlock;
    expect(block?.name).toBe('blockquote');
    editor.deleteBlockAt(block!.pos);
    expect(editor.getMarkdown()).not.toContain('인용문');
    expect(editor.getMarkdown()).toContain('뒤 문단');

    let imgPos = -1;
    editor.view.state.doc.descendants((n, pos) => {
      if (n.type.name === 'image') imgPos = pos;
      return true;
    });
    editor.setImageAttrs(imgPos, { zoom: '50%', useHtml: true });
    expect(editor.getMarkdown()).toMatch(/<img[^>]*zoom:\s*50%/);
    editor.deleteImageAt(imgPos);
    expect(editor.getMarkdown()).not.toContain('a.png');
  });
});

describe('0.1.3: table source alignment, image and graphic actions', () => {
  it('aligns table source (wide Hangul = 2 columns) and keeps aligned tables aligned', async () => {
    const { displayWidth } = await import('../src/core/markdown/textWidth');
    expect(displayWidth('한글ab')).toBe(6);

    const editor = makeEditor('| 이름 | 값 |\n| :-- | --: |\n| 사과 | 1000 |\n| b | 2 |\n');
    placeCursor(editor, '사과');
    expect(editor.getContextInfo().tablePretty).toBe(false);
    editor.applyFormatCommand('table:togglePretty');
    expect(editor.getContextInfo().tablePretty).toBe(true);
    const md = editor.getMarkdown();
    const lines = md.trim().split('\n');
    expect(lines).toEqual(['| 이름 |   값 |', '| :--- | ---: |', '| 사과 | 1000 |', '| b    |    2 |']);
    expect(new Set(lines.map((l) => displayWidth(l))).size).toBe(1);

    // Re-opening aligned source keeps it aligned after edits
    const again = makeEditor(md);
    placeCursor(again, '사과');
    expect(again.getContextInfo().tablePretty).toBe(true);
    expect(again.getMarkdown()).toBe(md);
  });

  it('offers image file actions and table alignment in the menu', () => {
    const img = labels(
      buildEditorMenu(ctx({ image: { pos: 1, src: 'img/a.png', zoom: null, useHtml: false, align: null } }))
    );
    expect(img).toEqual(
      expect.arrayContaining([
        '다른 이름으로 이미지 저장...',
        '이미지 폴더로 복사',
        '이미지 이동 / 이름 바꾸기...',
        '이미지 업로드'
      ])
    );
    const web = buildEditorMenu(
      ctx({ image: { pos: 1, src: 'https://x/a.png', zoom: null, useHtml: false, align: null } })
    );
    const move = findItem(web, '이미지 이동 / 이름 바꾸기...');
    expect(move?.type === 'item' && move.disabled).toBe(true);

    const pretty = findItem(buildEditorMenu(ctx({ inTable: true, tablePretty: true })), '표 소스 정렬');
    expect(pretty?.type === 'item' && pretty.checked).toBe(true);
  });

  it('offers copy as image / save as on diagrams and math', () => {
    const c = ctx();
    c.graphic = 'diagram';
    const entries = buildEditorMenu(c);
    expect(labels(entries).slice(0, 2)).toEqual([
      '다이어그램을 이미지로 복사',
      '다른 이름으로 다이어그램 저장 (PNG / SVG)...'
    ]);
    const first = entries[0];
    if (first.type === 'item') first.run();
    expect(c.actions.copyGraphic).toHaveBeenCalled();
    expect(labels(buildEditorMenu(ctx())).some((l) => l.includes('이미지로 복사'))).toBe(false);
  });

  it('builds a standalone SVG for export', async () => {
    const { toStandaloneSvg, findGraphic } = await import('../src/renderer/editor/graphicExport');
    const host = document.createElement('div');
    host.className = 'pm-math-block';
    host.innerHTML = '<svg viewBox="0 0 10 10"><path fill="currentColor" d="M0 0h10v10z"/></svg>';
    document.body.appendChild(host);
    const svg = host.querySelector('svg') as SVGSVGElement;
    svg.getBoundingClientRect = () => ({
      width: 40,
      height: 20,
      top: 0,
      left: 0,
      right: 40,
      bottom: 20,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });
    expect(findGraphic(svg.querySelector('path'))?.kind).toBe('math');
    const out = toStandaloneSvg(svg);
    expect(out.width).toBe(40);
    expect(out.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(out.svg).not.toContain('currentColor');
  });
});

describe('view menu (show / hide UI)', () => {
  const state = { clean: false, toolbar: true, tabBar: false, statusBar: true, sidebar: false };

  it('lists clean view and each UI part with its current visibility', () => {
    const entries = buildViewMenu(state, { toggleClean: vi.fn(), setPart: vi.fn() }, (l) =>
      l === '깔끔하게 보기' ? 'Ctrl+Alt+H' : undefined
    );
    const items = entries.filter((e) => e.type === 'item') as Extract<MenuEntry, { type: 'item' }>[];
    expect(items.map((i) => i.label)).toEqual([
      '깔끔하게 보기 (UI 숨기기)',
      '도구 모음',
      '탭 막대',
      '상태 표시줄',
      '사이드바'
    ]);
    expect(items[0].shortcut).toBe('Ctrl+Alt+H');
    expect(items.map((i) => !!i.checked)).toEqual([false, true, false, true, false]);
  });

  it('toggles clean view and flips each part', () => {
    const toggleClean = vi.fn();
    const setPart = vi.fn();
    const items = buildViewMenu(state, { toggleClean, setPart }).filter((e) => e.type === 'item') as Extract<
      MenuEntry,
      { type: 'item' }
    >[];
    void items[0].run();
    void items[1].run();
    void items[2].run();
    expect(toggleClean).toHaveBeenCalledTimes(1);
    expect(setPart).toHaveBeenNthCalledWith(1, 'toolbar', false);
    expect(setPart).toHaveBeenNthCalledWith(2, 'tabBar', true);
  });

  it('offers to exit while clean view is on', () => {
    const entries = buildViewMenu({ ...state, clean: true }, { toggleClean: vi.fn(), setPart: vi.fn() });
    expect(labels(entries)[0]).toBe('깔끔하게 보기 끝내기');
  });

  it('is appended to the editor menu as a View submenu', () => {
    const withView = buildEditorMenu({
      ...ctx(),
      view: { state, actions: { toggleClean: vi.fn(), setPart: vi.fn() } }
    });
    expect(labels(withView)).toContain('보기 ▸');
    expect(labels(buildEditorMenu(ctx()))).not.toContain('보기 ▸');
  });
});
