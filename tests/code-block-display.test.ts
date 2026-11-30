import { afterEach, describe, expect, it } from 'vitest';
import { createMarkdownEditor } from '../src/renderer/editor/createEditor';
import { setCodeLineNumberMode } from '../src/renderer/editor/nodeviews/codeBlockView';

function mountDoc(md: string) {
  const mount = document.createElement('div');
  document.body.appendChild(mount);
  const editor = createMarkdownEditor(mount, md, { enableTableToolbar: false });
  const blocks = Array.from(mount.querySelectorAll<HTMLElement>('.pm-fences'));
  return {
    mount,
    blocks,
    cleanup: () => {
      editor.destroy();
      mount.remove();
    }
  };
}

const hasGutter = (block: HTMLElement) => block.querySelector('.cm-lineNumbers') !== null;

describe('code block line numbers and highlighted lines', () => {
  afterEach(() => setCodeLineNumberMode('code'));

  it('numbers recognized languages only in the default mode', () => {
    const { blocks, cleanup } = mountDoc(
      '```python\nprint(1)\n```\n\n```text\nplain\n```\n\n```\nnone\n```\n\n```mermaid\ngraph TD; A-->B\n```\n'
    );
    expect(blocks).toHaveLength(4);
    const [py, text, none, mermaid] = blocks;
    expect(hasGutter(py)).toBe(true);
    expect(py.classList.contains('pm-fences-numbered')).toBe(true);
    expect(hasGutter(text)).toBe(false);
    expect(hasGutter(none)).toBe(false);
    expect(hasGutter(mermaid)).toBe(false);
    cleanup();
  });

  it('follows the global mode and lets block options override it', () => {
    const { blocks, cleanup } = mountDoc(
      '```python\na\n```\n\n```text\nb\n```\n\n```text showLineNumbers\nc\n```\n\n```python noLineNumbers\nd\n```\n'
    );
    const [py, text, textOn, pyOff] = blocks;

    setCodeLineNumberMode('all');
    expect([py, text, textOn, pyOff].map(hasGutter)).toEqual([true, true, true, false]);

    setCodeLineNumberMode('off');
    expect([py, text, textOn, pyOff].map(hasGutter)).toEqual([false, false, true, false]);

    setCodeLineNumberMode('code');
    expect([py, text, textOn, pyOff].map(hasGutter)).toEqual([true, false, true, false]);
    cleanup();
  });

  it('highlights the lines listed in {…} and keeps meta on the DOM', () => {
    const { blocks, cleanup } = mountDoc('```js {2,4-5}\nl1\nl2\nl3\nl4\nl5\n```\n');
    const [block] = blocks;
    expect(block.getAttribute('data-meta')).toBe('{2,4-5}');
    const hl = Array.from(block.querySelectorAll('.cm-line.cm-hl-line')).map((l) => l.textContent);
    expect(hl).toEqual(['l2', 'l4', 'l5']);
    const input = block.querySelector<HTMLInputElement>('.pm-fences-lang-input');
    expect(input?.value).toBe('js {2,4-5}');
    cleanup();
  });
});

describe('code block title', () => {
  it('shows a title bar only when title= is set', () => {
    const { blocks, cleanup } = mountDoc(
      '```python title="my app.py"\nprint(1)\n```\n\n```python\nprint(2)\n```\n'
    );
    const [titled, plain] = blocks;
    const bar = titled.querySelector<HTMLElement>('.pm-fences-title')!;
    expect(bar.hidden).toBe(false);
    expect(bar.textContent).toBe('my app.py');
    expect(titled.classList.contains('pm-fences-titled')).toBe(true);
    expect(plain.querySelector<HTMLElement>('.pm-fences-title')!.hidden).toBe(true);
    expect(plain.classList.contains('pm-fences-titled')).toBe(false);
    cleanup();
  });
});
