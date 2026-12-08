import { describe, expect, it } from 'vitest';
import {
  addColumnBefore,
  addRowBefore,
  EditorState,
  moveColumnLeft,
  moveColumnRight,
  moveRowDown,
  moveRowUp,
  resizeTableDimensions,
  TextSelection
} from '../src/core/editor';
import { createMarkdownEditor } from '../src/renderer/editor/createEditor';
import {
  isDiagramLanguage,
  renderFlowchartSvg,
  renderSequenceDiagramSvg
} from '../src/renderer/editor/diagrams/diagramRenderer';
import { parseMarkdown } from '../src/renderer/editor/markdown/parser';
import { serializeMarkdown } from '../src/renderer/editor/markdown/serializer';
import { renderMathToSvgHtml, setMathAutoNumbering } from '../src/renderer/editor/math/mathjaxEngine';
import { editorSchema } from '../src/renderer/editor/schema';
import { sanitizeRichHtml } from '../src/shared/htmlSanitize';
import { mergeAppSettings, normalizeThemeId } from '../src/shared/settings';

describe('Extended syntax & editor features', () => {
  it('round-trips block HTML, inline HTML, comments, and HTML <img> with zoom/width', () => {
    const md = [
      '인라인 <span style="color:red">빨강</span> 및 <kbd>Ctrl</kbd> 테스트입니다.',
      '',
      '<img src="assets/demo.png" alt="데모" style="zoom:50%" />',
      '',
      '<video controls>',
      '  <source src="movie.mp4" type="video/mp4">',
      '</video>',
      '',
      '<!-- 숨김 주석 -->'
    ].join('\n');

    const doc = parseMarkdown(md);
    expect(doc.child(0).child(1).type.name).toBe('html_inline');
    expect(doc.child(1).firstChild?.type.name).toBe('image');
    expect(doc.child(1).firstChild?.attrs.zoom).toBe('50%');
    expect(doc.child(1).firstChild?.attrs.useHtml).toBe(true);
    expect(doc.child(2).type.name).toBe('html_block');
    expect(doc.child(3).type.name).toBe('html_block');

    const serialized = serializeMarkdown(doc);
    expect(serialized).toContain('<span style="color:red">빨강</span>');
    expect(serialized).toContain('<kbd>Ctrl</kbd>');
    expect(serialized).toContain('style="zoom:50%"');
    expect(serialized).toContain('<video controls>');
    expect(serialized).toContain('<!-- 숨김 주석 -->');

    const unsafe =
      '<div onclick="alert(1)"><script>bad()</script><a href="javascript:evil()">x</a><video controls></video></div>';
    const sanitized = sanitizeRichHtml(unsafe);
    expect(sanitized).not.toContain('<script');
    expect(sanitized).not.toContain('onclick');
    expect(sanitized).not.toContain('javascript:');
    // The sanitizer re-serializes from a parsed DOM, so boolean attributes come back as `controls=""`
    expect(sanitized).toMatch(/<video controls(="")?><\/video>/);
  });

  it('renders sequence and flowchart diagrams to crisp SVG', () => {
    expect(isDiagramLanguage('mermaid')).toBe(true);
    expect(isDiagramLanguage('sequence')).toBe(true);
    expect(isDiagramLanguage('flow')).toBe(true);
    expect(isDiagramLanguage('typescript')).toBe(false);

    const seqSvg = renderSequenceDiagramSvg(
      'Title: 인사\nAlice->Bob: 안녕\nNote right of Bob: 생각\nBob-->Alice: 반가워'
    );
    expect(seqSvg).toContain('<svg');
    expect(seqSvg).toContain('Alice');
    expect(seqSvg).toContain('Bob');
    expect(seqSvg).toContain('안녕');

    const flowSvg = renderFlowchartSvg(
      'st=>start: 시작\nop=>operation: 처리\ncond=>condition: 확인?\ne=>end: 끝\nst->op->cond\ncond(yes)->e\ncond(no)->op'
    );
    expect(flowSvg).toContain('<svg');
    expect(flowSvg).toContain('시작');
    expect(flowSvg).toContain('확인?');
  });

  it('supports MathJax \\xymatrix commutative diagrams and AMS auto-numbering', async () => {
    const xyRes = await renderMathToSvgHtml(
      '\\xymatrix{ A \\ar[r]^f \\ar[d]_g & B \\ar[d]^h \\\\ C \\ar[r]_k & D }',
      true
    );
    expect(xyRes.error).toBeUndefined();
    expect(xyRes.html).toContain('<svg');
    expect(xyRes.html).toContain('pm-xymatrix-svg');

    setMathAutoNumbering(true);
    const numRes = await renderMathToSvgHtml('\\begin{equation}E = mc^2\\end{equation}', true);
    expect(numRes.error).toBeUndefined();
    expect(numRes.html).toContain('<svg');
    setMathAutoNumbering(false);
  }, 20000);

  it('supports advanced table operations: move rows/cols, insert before, and resize dimensions', () => {
    const doc = parseMarkdown(['| A | B |', '| --- | --- |', '| r1c1 | r1c2 |', '| r2c1 | r2c2 |'].join('\n'));
    let state = EditorState.create({ schema: editorSchema, doc });

    // Place caret in row 2, col 0 ("r2c1")
    const r2Pos = doc.child(0).child(0).nodeSize + doc.child(0).child(1).nodeSize + 4;
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, r2Pos)));

    moveRowUp(state, (tr) => {
      state = state.apply(tr);
    });
    expect(serializeMarkdown(state.doc)).toContain('| r2c1 | r2c2 |\n| r1c1 | r1c2 |');

    moveRowDown(state, (tr) => {
      state = state.apply(tr);
    });
    expect(serializeMarkdown(state.doc)).toContain('| r1c1 | r1c2 |\n| r2c1 | r2c2 |');

    moveColumnRight(state, (tr) => {
      state = state.apply(tr);
    });
    expect(serializeMarkdown(state.doc)).toContain('| B | A |');

    moveColumnLeft(state, (tr) => {
      state = state.apply(tr);
    });
    expect(serializeMarkdown(state.doc)).toContain('| A | B |');

    addRowBefore(state, (tr) => {
      state = state.apply(tr);
    });
    expect(state.doc.child(0).childCount).toBe(4);

    addColumnBefore(state, (tr) => {
      state = state.apply(tr);
    });
    expect(state.doc.child(0).child(0).childCount).toBe(3);

    resizeTableDimensions(2, 4)(state, (tr) => {
      state = state.apply(tr);
    });
    expect(state.doc.child(0).childCount).toBe(2);
    expect(state.doc.child(0).child(0).childCount).toBe(4);
  });

  it('computes detailed document/selection stats and merges conf.user.json settings & 5 themes', () => {
    expect(normalizeThemeId('pixyll')).toBe('pixyll');
    expect(normalizeThemeId('whitey')).toBe('whitey');
    for (const id of ['mint', 'lavender', 'blossom', 'sky'] as const) {
      expect(normalizeThemeId(id)).toBe(id);
    }
    expect(normalizeThemeId('toString')).toBe('default');
    expect(normalizeThemeId('unknown')).toBe('default');
    const merged = mergeAppSettings({
      theme: 'pixyll',
      fontSize: 18,
      smartQuotes: true,
      keyBinding: { '항상 위에': 'Ctrl+Shift+P' }
    });
    expect(merged.theme).toBe('pixyll');
    expect(merged.fontSize).toBe(18);
    expect(merged.smartQuotes).toBe(true);
    expect(merged.keyBinding['항상 위에']).toBe('Ctrl+Shift+P');

    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const editor = createMarkdownEditor(mount, '첫 번째 줄\n\n두 번째 문단입니다.', {
      enableTableToolbar: false
    });
    editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, 1, 5)));
    const stats = editor.getStats();
    expect(stats.words).toBeGreaterThanOrEqual(5);
    expect(stats.lines).toBeGreaterThanOrEqual(2);
    expect(stats.selectedChars).toBeGreaterThan(0);

    editor.destroy();
    mount.remove();
  });

  it('resolves Markdown reference-style links and images cleanly', () => {
    const md = [
      '![Figure 1: The Transformer][fig1]',
      '',
      '자세한 내용은 [논문 링크][paper] 참고.',
      '',
      '[fig1]: ./assets/transformer.png "Transformer Architecture"',
      '[paper]: https://arxiv.org/abs/1706.03762'
    ].join('\n');

    const doc = parseMarkdown(md);
    const imgNode = doc.child(0).firstChild;
    expect(imgNode?.type.name).toBe('image');
    expect(imgNode?.attrs.src).toBe('./assets/transformer.png');
    expect(imgNode?.attrs.alt).toBe('Figure 1: The Transformer');
    expect(imgNode?.attrs.title).toBe('Transformer Architecture');

    const serialized = serializeMarkdown(doc);
    expect(serialized).toContain('![Figure 1: The Transformer](./assets/transformer.png "Transformer Architecture")');
    expect(serialized).toContain('[논문 링크](https://arxiv.org/abs/1706.03762)');
  });
});
