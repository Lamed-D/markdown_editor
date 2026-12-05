import { afterEach, describe, expect, it } from 'vitest';
import { TextSelection, undo } from '../src/core/editor';
import {
  createMarkdownEditor,
  findStyledScopeRange,
  findTextUnitRange,
  type MarkdownEditorController
} from '../src/renderer/editor/createEditor';
import { countNumberedEquations } from '../src/renderer/editor/math/mathjaxEngine';
import {
  applyLineEnding,
  detectLineEnding,
  isSafeThemeName,
  mergeAppSettings,
  pushRecentPath
} from '../src/shared/settings';
import { decodeTextBuffer } from '../src/shared/textEncoding';
import { flattenMarkdownFiles, sortFileTree, type FileSortMode } from '../src/shared/fileView';

const editors: MarkdownEditorController[] = [];

function makeEditor(md: string): MarkdownEditorController {
  const mount = document.createElement('div');
  document.body.appendChild(mount);
  const editor = createMarkdownEditor(mount, md, { enableTableToolbar: false });
  editors.push(editor);
  return editor;
}

function placeCursor(editor: MarkdownEditorController, text: string, offsetInText = 0): number {
  let found = -1;
  editor.view.state.doc.descendants((node, pos) => {
    if (found !== -1) return false;
    if (node.isText && node.text?.includes(text)) {
      found = pos + (node.text.indexOf(text) ?? 0) + offsetInText;
      return false;
    }
    return true;
  });
  if (found === -1) throw new Error(`text not found: ${text}`);
  editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, found)));
  return found;
}

afterEach(() => {
  while (editors.length) editors.pop()?.destroy();
  document.body.innerHTML = '';
});

describe('settings helpers (line endings, recent files, themes)', () => {
  it('detects and converts line endings', () => {
    expect(detectLineEnding('a\r\nb')).toBe('crlf');
    expect(detectLineEnding('a\nb')).toBe('lf');
    expect(applyLineEnding('a\r\nb\rc\nd', 'lf')).toBe('a\nb\nc\nd');
    expect(applyLineEnding('a\nb', 'crlf')).toBe('a\r\nb');
    expect(applyLineEnding('a\r\nb', 'crlf')).toBe('a\r\nb');
  });

  it('keeps a deduplicated most-recent-first list', () => {
    let list: string[] = [];
    list = pushRecentPath(list, 'C:\\docs\\a.md');
    list = pushRecentPath(list, 'C:\\docs\\b.md');
    list = pushRecentPath(list, 'c:/DOCS/A.md');
    expect(list).toEqual(['c:/DOCS/A.md', 'C:\\docs\\b.md']);
    const many = Array.from({ length: 30 }, (_, i) => `f${i}.md`).reduce<string[]>(
      (acc, p) => pushRecentPath(acc, p),
      []
    );
    expect(many).toHaveLength(20);
    expect(many[0]).toBe('f29.md');
  });

  it('accepts only plain user theme names', () => {
    expect(isSafeThemeName('my-theme')).toBe(true);
    expect(isSafeThemeName('한글 테마')).toBe(true);
    expect(isSafeThemeName('../evil')).toBe(false);
    expect(isSafeThemeName('a\\b')).toBe(false);
    expect(isSafeThemeName('')).toBe(false);
  });

  it('merges new settings with safe defaults', () => {
    const s = mergeAppSettings({
      autoSave: true,
      defaultLineEnding: 'crlf',
      customTheme: '../x',
      pdfPageSize: 'Letter',
      showStatusBar: false
    } as never);
    expect(s.autoSave).toBe(true);
    expect(s.defaultLineEnding).toBe('crlf');
    expect(s.customTheme).toBe('');
    expect(s.pdfPageSize).toBe('Letter');
    expect(s.showStatusBar).toBe(false);
    expect(s.showToolbar).toBe(true);
    expect(mergeAppSettings({ pdfPageSize: 'B9' } as never).pdfPageSize).toBe('A4');
  });
});

describe('text decoding (Reopen with Encoding)', () => {
  it('decodes UTF-8, BOMs and falls back to EUC-KR', () => {
    const utf8 = new TextEncoder().encode('한글 abc');
    expect(decodeTextBuffer(utf8)).toEqual({ text: '한글 abc', encoding: 'utf-8' });

    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]);
    expect(decodeTextBuffer(bom).text).toBe('한글 abc');

    const utf16 = new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x5c, 0xd5]);
    expect(decodeTextBuffer(utf16)).toEqual({ text: 'A한', encoding: 'utf-16le' });

    // "한글" in EUC-KR / CP949 is invalid UTF-8
    const eucKr = new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb]);
    expect(decodeTextBuffer(eucKr)).toEqual({ text: '한글', encoding: 'euc-kr' });

    // An explicit encoding wins over detection
    expect(decodeTextBuffer(utf8, 'windows-1252').encoding).toBe('windows-1252');
  });
});

describe('equation auto-numbering helpers', () => {
  it('counts numbered equations per display block', () => {
    expect(countNumberedEquations('a=b')).toBe(1);
    expect(countNumberedEquations('a=b \\notag')).toBe(0);
    expect(countNumberedEquations('a=b \\tag{x}')).toBe(0);
    expect(countNumberedEquations('\\begin{align} a&=b \\\\ c&=d \\end{align}')).toBe(2);
    expect(countNumberedEquations('\\begin{align} a&=b \\nonumber \\\\ c&=d \\end{align}')).toBe(1);
    expect(countNumberedEquations('\\begin{align*} a&=b \\end{align*}')).toBe(0);
    expect(countNumberedEquations('')).toBe(0);
  });
});

describe('Edit menu: select / delete scopes', () => {
  it('finds word and sentence ranges around the cursor', () => {
    const editor = makeEditor('첫 문장입니다. 두번째 hello world 문장! 끝');
    const pos = placeCursor(editor, 'hello', 2);
    const word = findTextUnitRange(editor.view.state, 'word', pos);
    expect(word && editor.view.state.doc.textBetween(word.from, word.to)).toBe('hello');
    const sentence = findTextUnitRange(editor.view.state, 'sentence', pos);
    expect(sentence && editor.view.state.doc.textBetween(sentence.from, sentence.to)).toBe('두번째 hello world 문장!');
  });

  it('selects the styled scope under the cursor', () => {
    const editor = makeEditor('앞 **굵은 글자 범위** 뒤');
    placeCursor(editor, '글자', 1);
    const range = findStyledScopeRange(editor.view.state);
    expect(range && editor.view.state.doc.textBetween(range.from, range.to)).toBe('굵은 글자 범위');
  });

  it('deletes a word and a whole block', () => {
    const editor = makeEditor('하나 둘 셋\n\n두번째 문단');
    placeCursor(editor, '둘', 1);
    editor.runAction('delete', 'word');
    expect(editor.getMarkdown()).toContain('하나  셋');
    editor.runAction('delete', 'block');
    expect(editor.getMarkdown().trim()).toBe('두번째 문단');
  });
});

describe('Paragraph / Format menu actions', () => {
  it('toggles and sets task status', () => {
    const editor = makeEditor('- [ ] 할 일');
    placeCursor(editor, '할 일', 1);
    editor.runAction('task', 'toggle');
    expect(editor.getMarkdown()).toContain('- [x] 할 일');
    editor.runAction('task', 'incomplete');
    expect(editor.getMarkdown()).toContain('- [ ] 할 일');
    editor.runAction('task', 'complete');
    expect(editor.getMarkdown()).toContain('- [x] 할 일');
  });

  it('task items in a list mixed with plain items: checkbox, status and Enter', () => {
    const editor = makeEditor('- 항목\n- [ ] 할 일\n');
    const box = editor.view.dom.querySelector('li.pm-task-item input.pm-task-checkbox');
    expect(box).not.toBeNull();
    expect(editor.view.dom.querySelectorAll('li.pm-task-item')).toHaveLength(1);
    placeCursor(editor, '할 일', 1);
    editor.runAction('task', 'toggle');
    expect(editor.getMarkdown()).toBe('- 항목\n- [x] 할 일\n');
    // Enter at the end of a checked item starts an unchecked one
    placeCursor(editor, '할 일', 3);
    const { state } = editor.view;
    const pos = state.selection.from;
    editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos)));
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    editor.view.dispatch(editor.view.state.tr.insertText('다음'));
    expect(editor.getMarkdown()).toBe('- 항목\n- [x] 할 일\n- [ ] 다음\n');
    // A plain item stays plain
    placeCursor(editor, '항목', 1);
    expect(editor.runAction('task', 'toggle')).toBeNull();
    expect(editor.getMarkdown().startsWith('- 항목\n')).toBe(true);
  });

  it.each([
    ['task list', '- [ ] 할 일\n', '- [x] 할 일\n'],
    ['mixed list', '- 항목\n- [ ] 할 일\n', '- 항목\n- [x] 할 일\n']
  ])('a mouse click on a checkbox toggles it once (%s)', (_name, md, toggled) => {
    const editor = makeEditor(md);
    const box = () => editor.view.dom.querySelector('input.pm-task-checkbox') as HTMLElement;
    // mousedown toggles; the click that follows must not toggle back
    box().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    box().dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    expect(editor.getMarkdown()).toBe(toggled);
    // A click alone (keyboard) also toggles
    box().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(editor.getMarkdown()).toBe(md);
  });

  it('inserts paragraphs before/after, footnotes and comments', () => {
    const editor = makeEditor('본문');
    placeCursor(editor, '본문', 1);
    editor.runAction('insertParagraph', 'before');
    editor.view.dispatch(editor.view.state.tr.insertText('앞 문단'));
    expect(editor.getMarkdown().trim()).toBe('앞 문단\n\n본문');

    placeCursor(editor, '본문', 2);
    editor.runAction('insertFootnote');
    expect(editor.getMarkdown()).toMatch(/본문\[\^1\]/);
    expect(editor.getMarkdown()).toMatch(/\[\^1\]:/);

    placeCursor(editor, '앞 문단', 0);
    editor.runAction('insertComment');
    expect(editor.getMarkdown()).toContain('<!-- 주석 -->');
  });

  it('wraps the selection in a code fence without a default language', () => {
    const editor = makeEditor('const a = 1;');
    editor.view.dispatch(
      editor.view.state.tr.setSelection(
        TextSelection.create(editor.view.state.doc, 1, editor.view.state.doc.content.size - 1)
      )
    );
    editor.applyFormatCommand('code_block');
    expect(editor.getMarkdown().trim()).toBe('```\nconst a = 1;\n```');
  });

  it('copies table markdown and code content', () => {
    const editor = makeEditor('| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```js\nlet x = 1;\n```');
    placeCursor(editor, '1', 0);
    const table = editor.runAction('copyTable');
    expect(table).toContain('| A | B |');
    expect(table).toContain('| 1 | 2 |');
    expect(editor.runAction('copyTable')).not.toBeNull();
  });

  it('returns selection as markdown and plain text', () => {
    const editor = makeEditor('일반 **굵게** 끝');
    editor.view.dispatch(
      editor.view.state.tr.setSelection(
        TextSelection.create(editor.view.state.doc, 1, editor.view.state.doc.content.size - 1)
      )
    );
    expect(editor.getSelectionMarkdown()).toBe('일반 **굵게** 끝');
    expect(editor.getSelectionText()).toBe('일반 굵게 끝');
  });

  it('pastes multi-line plain text as paragraphs without markdown parsing', () => {
    const editor = makeEditor('');
    editor.insertPlainText('# 제목 아님\n**굵게 아님**');
    const md = editor.getMarkdown();
    expect(md).toContain('\\# 제목 아님');
    expect(md).not.toMatch(/^# /m);
  });
});

describe('per-tab editor state', () => {
  it('restores a saved state together with its undo history', () => {
    const editor = makeEditor('탭 하나');
    editor.view.dispatch(editor.view.state.tr.insertText(' 수정', editor.view.state.doc.content.size - 1));
    const saved = editor.getState();
    expect(editor.getMarkdown()).toContain('탭 하나 수정');

    // Another tab takes over the editor
    editor.setMarkdown('다른 탭');
    expect(editor.getMarkdown()).toContain('다른 탭');

    // Switching back restores both content and history
    editor.setState(saved);
    expect(editor.getMarkdown()).toContain('탭 하나 수정');
    expect(undo(editor.view.state, (tr) => editor.view.dispatch(tr))).toBe(true);
    expect(editor.getMarkdown().trim()).toBe('탭 하나');
  });
});

describe('sidebar sort (⋮ → 정렬)', () => {
  const tree = [
    { name: 'b10.md', path: '/r/b10.md', isDirectory: false, mtimeMs: 300, birthtimeMs: 10 },
    { name: 'b2.md', path: '/r/b2.md', isDirectory: false, mtimeMs: 100, birthtimeMs: 30 },
    { name: 'sub', path: '/r/sub', isDirectory: true, mtimeMs: 50, birthtimeMs: 5, children: [] },
    { name: 'A.md', path: '/r/A.md', isDirectory: false, mtimeMs: 200, birthtimeMs: 20 }
  ];
  const names = (mode: FileSortMode) => sortFileTree(tree, mode).map((n) => n.name);

  it('keeps folders first and sorts by the chosen order', () => {
    expect(names('natural')).toEqual(['sub', 'A.md', 'b2.md', 'b10.md']);
    expect(names('name')).toEqual(['sub', 'A.md', 'b10.md', 'b2.md']);
    expect(names('modified')).toEqual(['sub', 'b10.md', 'A.md', 'b2.md']);
    expect(names('created')).toEqual(['sub', 'b2.md', 'A.md', 'b10.md']);
  });

  it('sorts the flat Markdown list by modification time', () => {
    const items = flattenMarkdownFiles(tree, '/r', 'modified').map((i) => i.name);
    expect(items).toEqual(['b10.md', 'A.md', 'b2.md']);
  });

  it('reverses the order and can mix folders with files', () => {
    expect(sortFileTree(tree, 'natural', { reverse: true }).map((n) => n.name)).toEqual([
      'sub',
      'b10.md',
      'b2.md',
      'A.md'
    ]);
    expect(sortFileTree(tree, 'modified', { groupFolders: false }).map((n) => n.name)).toEqual([
      'b10.md',
      'A.md',
      'b2.md',
      'sub'
    ]);
    expect(flattenMarkdownFiles(tree, '/r', 'modified', { reverse: true }).map((i) => i.name)).toEqual([
      'b2.md',
      'A.md',
      'b10.md'
    ]);
  });
});
