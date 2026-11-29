import { afterEach, describe, expect, it } from 'vitest';
import { createMarkdownEditor, type MarkdownEditorController } from '../src/renderer/editor/createEditor';

const editors: Array<{ editor: MarkdownEditorController; mount: HTMLElement }> = [];

function mount(md: string): MarkdownEditorController {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const editor = createMarkdownEditor(el, md, { enableTableToolbar: false });
  editors.push({ editor, mount: el });
  return editor;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

const DOC = '---\ntitle: "Sample: A Title"\nauthor: \'Someone "quoted" here\'\n---\n\nBody text';

function parts(editor: MarkdownEditorController) {
  const wrap = editor.view.dom.querySelector('.pm-front-matter-wrap') as HTMLElement;
  const textarea = wrap.querySelector('textarea') as HTMLTextAreaElement;
  const preview = wrap.querySelector('.pm-front-matter-preview') as HTMLElement;
  return { wrap, textarea, preview };
}

function yamlOf(editor: MarkdownEditorController): string {
  return String(editor.view.state.doc.firstChild?.attrs.yaml ?? '');
}

afterEach(() => {
  while (editors.length) {
    const { editor, mount: el } = editors.pop()!;
    editor.destroy();
    el.remove();
  }
});

describe('front matter editing', () => {
  it('a click opens the YAML for editing', () => {
    const editor = mount(DOC);
    const { wrap, textarea, preview } = parts(editor);
    expect(wrap.classList.contains('pm-md-expand')).toBe(false);
    preview.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(parts(editor).wrap.classList.contains('pm-md-expand')).toBe(true);
    expect(document.activeElement).toBe(textarea);
    expect(textarea.value).toBe('title: "Sample: A Title"\nauthor: \'Someone "quoted" here\'');
  });

  it('stays in edit mode while typing (re-renders do not close it)', async () => {
    const editor = mount(DOC);
    const { preview, textarea } = parts(editor);
    preview.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));

    for (const extra of ['x', 'xy', 'xyz']) {
      textarea.value = `title: "Sample: A Title"${extra}\nauthor: 'Someone "quoted" here'`;
      textarea.dispatchEvent(new InputEvent('input', { bubbles: true }));
      // The re-render can blur the textarea for a moment
      textarea.dispatchEvent(new FocusEvent('blur'));
      await tick();
      const now = parts(editor);
      expect(now.wrap.classList.contains('pm-md-expand')).toBe(true);
      expect(now.textarea).toBe(textarea);
      expect(document.activeElement).toBe(textarea);
    }
    expect(yamlOf(editor)).toContain('A Title"xyz');
    expect(editor.getMarkdown()).toContain('title: "Sample: A Title"xyz');
  });

  it('commits IME composition text only when the composition ends', () => {
    const editor = mount(DOC);
    const { preview, textarea } = parts(editor);
    preview.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    const before = yamlOf(editor);

    textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    textarea.value = `${before}\nnote: 한`;
    textarea.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    expect(yamlOf(editor)).toBe(before);

    textarea.value = `${before}\nnote: 한글`;
    textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    expect(yamlOf(editor)).toBe(`${before}\nnote: 한글`);
  });

  it('leaves edit mode when focus really moves away, and on Escape', async () => {
    const editor = mount(DOC);
    const { preview, textarea } = parts(editor);
    preview.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    const other = document.createElement('input');
    document.body.appendChild(other);
    other.focus();
    textarea.dispatchEvent(new FocusEvent('blur'));
    await tick();
    expect(parts(editor).wrap.classList.contains('pm-md-expand')).toBe(false);
    other.remove();

    preview.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(parts(editor).wrap.classList.contains('pm-md-expand')).toBe(true);
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(parts(editor).wrap.classList.contains('pm-md-expand')).toBe(false);
  });
});
