/**
 * @fileoverview Saving and reopening must not damage a document: line breaks in cells and
 * headings, unused link definitions, indented code fences, link titles and intraword
 * underscores survive; raw-edited formatting is saved as formatting; typing ordinary text
 * does not trigger formatting; read-only mode also protects code blocks and images.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { EditorView as CMView } from '@codemirror/view';
import { TextSelection, type DocNode } from '../src/core/editor';
import { createMarkdownEditor, type MarkdownEditorController } from '../src/renderer/editor/createEditor';
import { parseMarkdown } from '../src/renderer/editor/markdown/parser';
import { serializeMarkdown } from '../src/renderer/editor/markdown/serializer';
import { parseMarkdownWithLines } from '../src/renderer/editor/markdown/sourceMap';
import { expandMarkSourceAtSelection, getRawRange } from '../src/renderer/editor/plugins/rawMarkEditPlugin';

/** Node type names, mark names and text of the whole tree: equal shapes mean equal documents. */
function shape(doc: DocNode): string {
  const parts: string[] = [];
  doc.descendants((node) => {
    const marks = node.marks.map((m) => m.type.name).join('+');
    parts.push(node.isText ? `"${node.text}"${marks ? `<${marks}>` : ''}` : node.type.name);
    return true;
  });
  return parts.join(' ');
}

/** Saves and reopens `times` times; returns every saved text. */
function saves(md: string, times = 3): string[] {
  const out: string[] = [];
  let cur = md;
  for (let i = 0; i < times; i++) {
    cur = serializeMarkdown(parseMarkdown(cur));
    out.push(cur);
  }
  return out;
}

function codeTexts(md: string): string[] {
  const texts: string[] = [];
  parseMarkdown(md).descendants((node) => {
    if (node.type.name === 'code_block') texts.push(node.textContent);
    return true;
  });
  return texts;
}

const editors: Array<{ editor: MarkdownEditorController; mount: HTMLElement }> = [];
const changes: string[] = [];

function mount(md: string): MarkdownEditorController {
  const el = document.createElement('div');
  document.body.appendChild(el);
  changes.length = 0;
  const editor = createMarkdownEditor(el, md, {
    enableTableToolbar: false,
    onChange: (markdown: string) => changes.push(markdown)
  });
  editors.push({ editor, mount: el });
  return editor;
}

function caretAt(editor: MarkdownEditorController, text: string, offset = 0): void {
  const { view } = editor;
  let target = -1;
  view.state.doc.descendants((node, pos) => {
    if (target >= 0) return false;
    if (node.isText && node.text?.includes(text)) target = pos + node.text.indexOf(text) + offset;
    return true;
  });
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, target)));
}

/** Types text at the caret one character at a time, through the input rules like real typing. */
function type(editor: MarkdownEditorController, text: string): void {
  const { view } = editor;
  for (const ch of text) {
    const { from, to } = view.state.selection;
    const deflt = () => view.state.tr.insertText(ch, from, to);
    const handled = view.state.plugins.some((p) => p.props.handleTextInput?.(view, from, to, ch, deflt));
    if (!handled) view.dispatch(deflt());
  }
}

function caretToEnd(editor: MarkdownEditorController): void {
  const { view } = editor;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size - 1)));
}

afterEach(() => {
  while (editors.length) {
    const { editor, mount: el } = editors.pop()!;
    editor.destroy();
    el.remove();
  }
});

describe('line breaks that would end the block are saved as <br>', () => {
  it('keeps a table cell with a line break in one row', () => {
    const md = '| a | b |\n| --- | --- |\n| x<br>y | z |\n';
    const [first, second, third] = saves(md);
    expect(first).toBe(md);
    expect(second).toBe(first);
    expect(third).toBe(first);
    const table = parseMarkdown(first).firstChild!;
    expect(table.childCount).toBe(2);
    expect(shape(parseMarkdown(first))).toBe(shape(parseMarkdown(md)));
  });

  it('keeps a heading with a line break one heading', () => {
    const md = '# Title<br>sub';
    const [first, second] = saves(md);
    expect(first).toBe(md);
    expect(second).toBe(first);
    const doc = parseMarkdown(first);
    expect(doc.childCount).toBe(1);
    expect(doc.firstChild!.type.name).toBe('heading');
  });

  it('keeps a footnote definition with a line break one definition', () => {
    const md = '[^1]: first<br>second';
    const [first, second] = saves(md);
    expect(second).toBe(first);
    expect(parseMarkdown(first).childCount).toBe(1);
    expect(shape(parseMarkdown(first))).toBe(shape(parseMarkdown(md)));
  });

  it('still writes a paragraph line break as two spaces and a newline', () => {
    expect(serializeMarkdown(parseMarkdown('a<br>b'))).toBe('a  \nb');
    expect(serializeMarkdown(parseMarkdown('- a  \n  b'))).toBe('- a  \n  b');
  });
});

describe('link definitions nothing refers to are kept', () => {
  it('keeps a comment definition and an unused definition in place, unchanged', () => {
    const md = '[//]: # (hidden note)\n\nText\n\n[unused]: https://example.com';
    const [first, second, third] = saves(md);
    expect(first).toBe(md);
    expect(second).toBe(md);
    expect(third).toBe(md);
  });

  it('keeps consecutive unused definitions together', () => {
    const md = 'Text\n\n[a]: https://a.example "A"\n[b]: <https://b.example>';
    expect(saves(md)).toEqual([md, md, md]);
  });

  it('keeps unused definitions while used ones are still written inline', () => {
    const md = 'See [docs][d] and [site].\n\n[d]: https://docs.example\n[site]: https://site.example\n[//]: # (note)';
    const [first, second] = saves(md);
    expect(first).toBe('See [docs](https://docs.example) and [site](https://site.example).\n\n[//]: # (note)');
    expect(second).toBe(first);
  });

  it('reports block start lines with a used definition taken out and an unused one kept', () => {
    const used = parseMarkdownWithLines('a [r]\n\n[r]: https://x.y\n\n# h\n\n- x\n- y\n');
    expect(used.doc.childCount).toBe(3);
    expect(used.topLines).toEqual([0, 4, 6]);
    const unused = parseMarkdownWithLines('a\n\n[r]: https://x.y\n\n# h\n\n- x\n- y\n');
    expect(unused.doc.childCount).toBe(4);
    expect(unused.topLines).toEqual([0, 2, 4, 6]);
  });

  it('does not touch definition-like lines in code', () => {
    const md = '```\n[x]: https://example.com\n```';
    expect(saves(md)).toEqual([md, md, md]);
  });
});

describe('indented code fences', () => {
  it('removes the fence indent from the code of a top-level fence', () => {
    const md = '  ```js\n  code\n    deeper\n  ```';
    expect(codeTexts(md)).toEqual(['code\n  deeper']);
    const out = saves(md);
    expect(out[0]).toBe('```js\ncode\n  deeper\n```');
    expect(out[1]).toBe(out[0]);
    expect(out[2]).toBe(out[0]);
  });

  it('keeps code in an ordered list item unchanged over three saves', () => {
    const md = '1. item\n\n   ```js\n   code\n     deeper\n   ```';
    expect(codeTexts(md)).toEqual(['code\n  deeper']);
    const out = saves(md);
    expect(out).toEqual([md, md, md]);
    expect(codeTexts(out[2])).toEqual(['code\n  deeper']);
  });

  it('keeps code in a list of ten or more items unchanged over three saves', () => {
    const items = Array.from({ length: 12 }, (_, i) => `${i + 1}. item ${i + 1}`);
    items[1] += '\n\n   ```js\n   early\n   ```';
    items[10] += '\n\n    ```js\n    late\n      deeper\n    ```';
    const md = items.join('\n\n');
    expect(codeTexts(md)).toEqual(['early', 'late\n  deeper']);
    const out = saves(md);
    expect(out[1]).toBe(out[0]);
    expect(out[2]).toBe(out[0]);
    for (const text of out) expect(codeTexts(text)).toEqual(['early', 'late\n  deeper']);
    expect(parseMarkdown(out[2]).childCount).toBe(1);
  });

  it('keeps code in a bullet list item unchanged', () => {
    const md = '- item\n\n  ```js\n  code\n    deeper\n  ```';
    expect(codeTexts(md)).toEqual(['code\n  deeper']);
    expect(saves(md)).toEqual([md, md, md]);
  });
});

describe('link titles', () => {
  const linkAttrs = (md: string) => {
    let attrs: Record<string, unknown> | null = null;
    parseMarkdown(md).descendants((node) => {
      const link = node.marks.find((m) => m.type.name === 'link');
      if (link) attrs = link.attrs;
      return true;
    });
    return attrs as Record<string, unknown> | null;
  };

  it.each([
    ['double quotes with an apostrophe', `[a](http://x.com "it's")`, `it's`],
    ['single quotes with double quotes', `[a](http://x.com 'say "hi"')`, 'say "hi"'],
    ['parentheses', '[a](http://x.com (plain title))', 'plain title'],
    ['parentheses with both quotes', `[a](http://x.com (it's "x"))`, `it's "x"`],
    ['double quotes with parentheses', '[a](http://x.com "a (b) c")', 'a (b) c'],
    ['double quotes with one parenthesis', '[a](http://x.com "a ) c")', 'a ) c']
  ])('%s', (_name, md, title) => {
    expect(linkAttrs(md)).toMatchObject({ href: 'http://x.com', title });
    const out = saves(md);
    expect(out[1]).toBe(out[0]);
    expect(out[2]).toBe(out[0]);
    expect(linkAttrs(out[2])).toMatchObject({ href: 'http://x.com', title });
  });

  it('reads an image title with an apostrophe', () => {
    const md = `![alt](pic.png "it's")`;
    const image = parseMarkdown(md).firstChild!.firstChild!;
    expect(image.attrs).toMatchObject({ src: 'pic.png', title: `it's` });
    expect(saves(md)).toEqual([md, md, md]);
  });

  it('keeps simple titles and destinations as before', () => {
    expect(saves('[a](http://x.com "title")', 1)[0]).toBe('[a](http://x.com "title")');
    expect(saves('[a](<my file.md>)', 1)[0]).toBe('[a](<my file.md>)');
    expect(saves('[a](my file.md)', 1)[0]).toBe('[a](<my file.md>)');
    expect(saves('[a](http://x.com/a_(b))', 1)[0]).toBe('[a](http://x.com/a_(b))');
  });
});

describe('underscores inside words are not emphasis', () => {
  it.each(['파일명_버전_최종', '報告_第二版_最終', 'имя_файла_тут', 'snake_case_name', '버전2_최종_3차'])(
    '%s stays plain text',
    (md) => {
      expect(shape(parseMarkdown(md))).toBe(`paragraph "${md}"`);
      expect(saves(md)).toEqual([md, md, md]);
    }
  );

  it('still reads _word_ as emphasis, also next to Korean text', () => {
    expect(shape(parseMarkdown('a _word_ b'))).toBe('paragraph "a " "word"<em> " b"');
    expect(shape(parseMarkdown('이것은 _강조_ 입니다'))).toBe('paragraph "이것은 " "강조"<em> " 입니다"');
  });
});

describe('saving while formatting is open for raw editing', () => {
  it('saves bold as bold and keeps the raw edit open', () => {
    const editor = mount('a **bold** b');
    caretAt(editor, 'bold', 2);
    expect(expandMarkSourceAtSelection(editor.view)).toBe(true);
    const range = getRawRange(editor.view.state)!;
    const head = editor.view.state.selection.head;
    expect(editor.getMarkdown()).toBe('a **bold** b');
    // Still open, caret where it was
    expect(getRawRange(editor.view.state)).toEqual(range);
    expect(editor.view.state.selection.head).toBe(head);
    expect(editor.view.state.doc.textContent).toBe('a **bold** b');
  });

  it('saves a link and a heading as what they are', () => {
    const link = mount('go [x](http://a) now');
    caretAt(link, 'x', 1);
    expect(expandMarkSourceAtSelection(link.view, 'link')).toBe(true);
    expect(link.getMarkdown()).toBe('go [x](http://a) now');

    const heading = mount('## Heading');
    caretAt(heading, 'Heading', 2);
    expect(expandMarkSourceAtSelection(heading.view, 'heading')).toBe(true);
    expect(heading.getMarkdown()).toBe('## Heading');
    expect(getRawRange(heading.view.state)).not.toBeNull();
  });

  it('reports the committed Markdown to onChange while typing in the raw text', () => {
    const editor = mount('a **bold** b');
    caretAt(editor, 'bold', 4);
    expandMarkSourceAtSelection(editor.view);
    const { head } = editor.view.state.selection;
    editor.view.dispatch(editor.view.state.tr.insertText('er', head));
    expect(changes[changes.length - 1]).toBe('a **bolder** b');
    expect(editor.getMarkdown()).toBe('a **bolder** b');
    expect(getRawRange(editor.view.state)).not.toBeNull();
  });
});

describe('typing ordinary text does not trigger formatting', () => {
  const typed = (text: string, initial = ''): MarkdownEditorController => {
    const editor = mount(initial);
    caretToEnd(editor);
    type(editor, text);
    return editor;
  };

  it.each([
    ['an identifier with underscores', 'my_var_', 'paragraph "my_var_"'],
    ['Korean words joined by underscores', '파일명_버전_', 'paragraph "파일명_버전_"'],
    ['a range written with tildes', '3~5일, 7~', 'paragraph "3~5일, 7~"'],
    ['a numeric range', '10~20~', 'paragraph "10~20~"'],
    ['prices', 'price $5 and $', 'paragraph "price $5 and $"']
  ])('%s', (_name, text, expected) => {
    expect(shape(typed(text).view.state.doc)).toBe(expected);
  });

  it('still formats intentional markup', () => {
    expect(shape(typed('a _word_').view.state.doc)).toBe('paragraph "a " "word"<em>');
    expect(shape(typed('H~2~').view.state.doc)).toBe('paragraph "H" "2"<sub>');
    expect(typed('$x^2$').getMarkdown()).toBe('$x^2$');
    expect(shape(typed('$x^2$').view.state.doc)).toBe('paragraph inline_math');
    expect(shape(typed('**bold**').view.state.doc)).toBe('paragraph "bold"<strong>');
  });

  it('keeps formatting already on the text', () => {
    const bold = mount('*a **b** c');
    caretToEnd(bold);
    type(bold, '*');
    expect(shape(bold.view.state.doc)).toBe('paragraph "a "<em> "b"<strong+em> " c"<em>');

    const link = mount('==see [docs](http://a) now=');
    caretToEnd(link);
    type(link, '=');
    expect(link.getMarkdown()).toBe('==see [docs](http://a) now==');
  });

  it('never fires inside inline code', () => {
    const editor = mount('`a *b`');
    caretToEnd(editor);
    type(editor, '*');
    expect(shape(editor.view.state.doc)).toBe('paragraph "a *b*"<code>');

    const math = mount('`$x`');
    caretToEnd(math);
    type(math, '$');
    expect(shape(math.view.state.doc)).toBe('paragraph "$x$"<code>');
  });
});

describe('read-only mode protects code blocks and images', () => {
  const codeMirror = (): CMView => CMView.findFromDOM(document.querySelector('.pm-fences .cm-editor') as HTMLElement)!;

  it('does not let the code block editor change the document', () => {
    const md = '```js\ncode\n```';
    const editor = mount(md);
    editor.setReadOnly(true);
    const cm = codeMirror();
    cm.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
    expect(editor.getMarkdown()).toBe(md);
    expect(cm.state.doc.toString()).toBe('code');
    // Selecting (for copy) still works
    cm.dispatch({ selection: { anchor: 0, head: 4 } });
    expect(cm.state.sliceDoc(cm.state.selection.main.from, cm.state.selection.main.to)).toBe('code');

    editor.setReadOnly(false);
    cm.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
    expect(editor.getMarkdown()).toBe('```js\nxcode\n```');
  });

  it('does not let the language box change the document', () => {
    const md = '```js\ncode\n```';
    const editor = mount(md);
    editor.setReadOnly(true);
    const input = document.querySelector('.pm-fences-lang-input') as HTMLInputElement;
    input.value = 'python';
    input.dispatchEvent(new Event('change'));
    expect(editor.getMarkdown()).toBe(md);
    expect(input.value).toBe('js');

    editor.setReadOnly(false);
    input.value = 'python';
    input.dispatchEvent(new Event('change'));
    expect(editor.getMarkdown()).toBe('```python\ncode\n```');
  });

  it('does not let the image controls change the document', () => {
    const md = '![alt](pic.png)';
    const editor = mount(md);
    editor.setReadOnly(true);
    const dom = document.querySelector('.pm-image') as HTMLElement;
    const img = dom.querySelector('.pm-image-img') as HTMLElement;
    const src = dom.querySelector('.pm-image-src') as HTMLInputElement;
    const handle = dom.querySelector('.pm-image-resize-handle') as HTMLElement;
    const buttons = Array.from(dom.querySelectorAll('.pm-image-action-btn')) as HTMLElement[];

    img.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(dom.classList.contains('pm-md-expand')).toBe(false);
    src.value = 'other.png';
    src.dispatchEvent(new Event('change'));
    expect(src.value).toBe('pic.png');
    handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 10 }));
    document.body.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 60 }));
    document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 60 }));
    // 50% zoom and the syntax toggle
    buttons[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    buttons[4].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(editor.getMarkdown()).toBe(md);

    editor.setReadOnly(false);
    img.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(dom.classList.contains('pm-md-expand')).toBe(true);
    src.value = 'other.png';
    src.dispatchEvent(new Event('change'));
    expect(editor.getMarkdown()).toBe('![alt](other.png)');
    buttons[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(editor.getMarkdown()).toContain('zoom:50%');
  });
});

describe('typing a task marker in a bullet item', () => {
  it('gives that item a checkbox and keeps the rest plain', () => {
    const editor = mount('- 하나\n- 둘\n');
    caretAt(editor, '둘', 0);
    type(editor, '[x] ');
    expect(editor.getMarkdown()).toBe('- 하나\n- [x] 둘\n');
    expect(editor.view.dom.querySelectorAll('li.pm-task-item input.pm-task-checkbox')).toHaveLength(1);
  });
});
