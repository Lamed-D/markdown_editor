import { describe, expect, it } from 'vitest';
import { createMarkdownEditor } from '../src/renderer/editor/createEditor';
import { renderMathToSvgHtml } from '../src/renderer/editor/math/mathjaxEngine';

describe('Code block, table, image, and MathJax 4 integration', () => {
  it('renders inline and display math via MathJax 4 to SVG', async () => {
    const inlineRes = await renderMathToSvgHtml('E = mc^2', false);
    expect(inlineRes.error).toBeUndefined();
    expect(inlineRes.html).toContain('<svg');

    const blockRes = await renderMathToSvgHtml('\\frac{a}{b}', true);
    expect(blockRes.error).toBeUndefined();
    expect(blockRes.html).toContain('<svg');
  }, 20000);

  it('mounts CodeMirror 6 nodeView for code_block, ImageView for image, and Table for table', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);

    const md = [
      '```javascript',
      'const a = 42;',
      '```',
      '',
      '![sample](https://example.com/pic.png)',
      '',
      '| C1 | C2 |',
      '| --- | --- |',
      '| 1 | 2 |'
    ].join('\n');

    const editor = createMarkdownEditor(mount, md, { enableTableToolbar: false });

    expect(mount.querySelector('.pm-fences .cm-editor')).not.toBeNull();
    expect(mount.querySelector('.pm-image-img')?.getAttribute('alt')).toBe('sample');
    expect(mount.querySelectorAll('table th').length).toBe(2);
    expect(mount.querySelectorAll('table td').length).toBe(2);

    editor.destroy();
    mount.remove();
  });
});
