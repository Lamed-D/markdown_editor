import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { TextSelection } from '../src/core/editor';
import { buildDocx } from '../src/main/export/docxBuilder';
import { headerFooterTemplates } from '../src/main/export/pdfExport';
import { applyDialogValues } from '../src/renderer/app/exportDialog';
import { cleanExportFragment, liftCoverPage } from '../src/renderer/app/exportHtml';
import { buildExportDoc } from '../src/renderer/app/exportModel';
import { createMarkdownEditor, type MarkdownEditorController } from '../src/renderer/editor/createEditor';
import { parseMarkdown } from '../src/renderer/editor/markdown/parser';
import { serializeMarkdown } from '../src/renderer/editor/markdown/serializer';
import { renderCover } from '../src/renderer/editor/nodeviews/frontMatterView';
import { splitCalloutTitle } from '../src/renderer/editor/schema';
import { frontMatterCover, frontMatterTitle, resolveDocStyle } from '../src/shared/docStyle';
import {
  DEFAULT_EXPORT_OPTIONS,
  normalizeExportOptions,
  type ExportBlock,
  type ExportDoc
} from '../src/shared/exportModel';
import { mergeAppSettings } from '../src/shared/settings';

const roundTrip = (md: string) => serializeMarkdown(parseMarkdown(md)).trim();

const editors: Array<{ editor: MarkdownEditorController; el: HTMLElement }> = [];
function mount(md: string): MarkdownEditorController {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const editor = createMarkdownEditor(el, md, { enableTableToolbar: false });
  editors.push({ editor, el });
  return editor;
}
afterEach(() => {
  while (editors.length) {
    const { editor, el } = editors.pop()!;
    editor.destroy();
    el.remove();
  }
});

describe('study callouts (syntax)', () => {
  it('reads the marker line of the study kinds as a title, with label and § reference', () => {
    const md = '> [!SUMMARY|정리 그림] 고전 프로그래밍 vs 머신러닝 §1.3\n> 본문';
    const node = parseMarkdown(md).child(0);
    expect(node.type.name).toBe('callout');
    expect(node.attrs).toMatchObject({
      kind: 'SUMMARY',
      label: '정리 그림',
      title: '고전 프로그래밍 vs 머신러닝 §1.3'
    });
    expect(node.textContent).toBe('본문');
    expect(roundTrip(md)).toBe(md);
    expect(splitCalloutTitle(String(node.attrs.title))).toEqual({
      heading: '고전 프로그래밍 vs 머신러닝',
      ref: '§1.3'
    });
    expect(splitCalloutTitle('§3.3~3.5')).toEqual({ heading: '', ref: '§3.3~3.5' });
  });

  it('keeps GitHub kinds as before: text after the marker is body, plain markers serialize unchanged', () => {
    const inline = parseMarkdown('> [!NOTE] 바로 본문').child(0);
    expect(inline.attrs).toMatchObject({ kind: 'NOTE', title: '', label: '' });
    expect(inline.textContent).toBe('바로 본문');
    expect(roundTrip('> [!WARNING]\n> 주의')).toBe('> [!WARNING]\n> 주의');
    expect(roundTrip('> [!TIP|요령]\n> 내용')).toBe('> [!TIP|요령]\n> 내용');
    expect(roundTrip('> [!QUESTION]\n> 점검 1')).toBe('> [!QUESTION]\n> 점검 1');
  });

  it('never writes a title on a GitHub kind (it would come back as body text)', () => {
    const doc = parseMarkdown('> [!NOTE]\n> 본문');
    const schema = doc.type.schema;
    const callout = schema.nodes.callout.create(
      { kind: 'NOTE', title: '제목' },
      schema.nodes.paragraph.create(null, schema.text('본문'))
    );
    expect(serializeMarkdown(schema.nodes.doc.create(null, callout)).trim()).toBe('> [!NOTE]\n> 본문');
  });

  it('draws badge, title and reference in the head bar, which still opens the block source', () => {
    mount('> [!CHECK|필기 점검] 빠진 내용 §3.4\n> 본문\n\n> [!NOTE]\n> 알림');
    const [check, note] = [...document.querySelectorAll('.pm-callout')];
    expect(check.classList.contains('pm-callout-check')).toBe(true);
    expect(check.querySelector('.pm-callout-title .pm-callout-badge')?.textContent).toBe('필기 점검');
    expect(check.querySelector('.pm-callout-heading')?.textContent).toBe('빠진 내용');
    expect(check.querySelector('.pm-callout-ref')?.textContent).toBe('§3.4');
    // Default head bar: the badge only (as before)
    expect(note.querySelector('.pm-callout-title')?.textContent).toBe(
      note.querySelector('.pm-callout-badge')?.textContent
    );
    expect(note.querySelector('.pm-callout-heading')).toBeNull();
  });

  it('turns `> [!SUMMARY] ` typed key by key into a card (and the GitHub kinds too)', () => {
    for (const [typed, kind, label] of [
      ['> [!SUMMARY] 본문', 'SUMMARY', ''],
      ['> [!memo|내 필기] 본문', 'MEMO', '내 필기'],
      ['> [!NOTE] 본문', 'NOTE', '']
    ]) {
      const editor = mount('');
      const { view } = editor;
      for (const ch of typed) {
        const { from, to } = view.state.selection;
        const deflt = () => view.state.tr.insertText(ch, from, to);
        const handled = view.state.plugins.some((p) => p.props.handleTextInput?.(view, from, to, ch, deflt));
        if (!handled) view.dispatch(deflt());
      }
      const first = view.state.doc.firstChild!;
      expect(first.type.name).toBe('callout');
      expect(first.attrs).toMatchObject({ kind, label });
      expect(first.textContent).toBe('본문');
    }
  });

  it('leaves `[!NOTE]` in a later line of a blockquote alone', () => {
    const editor = mount('> 첫 줄\n>\n> 둘째');
    const { view } = editor;
    // Replace "둘째" so `[!NOTE] ` starts the second paragraph of the quote
    let at = -1;
    view.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === '둘째') at = pos;
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at, at + 2)));
    for (const ch of '[!NOTE] ') {
      const { from, to } = view.state.selection;
      const deflt = () => view.state.tr.insertText(ch, from, to);
      const handled = view.state.plugins.some((p) => p.props.handleTextInput?.(view, from, to, ch, deflt));
      if (!handled) view.dispatch(deflt());
    }
    expect(view.state.doc.firstChild?.type.name).toBe('blockquote');
  });
});

describe('document style choice', () => {
  it('prefers the export choice, then front matter, then the app setting', () => {
    const withFm = '---\ntitle: x\nstyle: study\n---\n\n본문';
    expect(resolveDocStyle(withFm, 'default')).toBe('study');
    expect(resolveDocStyle('본문', 'study')).toBe('study');
    expect(resolveDocStyle('본문', 'default')).toBe('default');
    expect(resolveDocStyle(withFm, 'default', 'default')).toBe('default');
    expect(resolveDocStyle('---\nstyle: fancy\n---\n', 'default')).toBe('default');
  });

  it('normalizes the new settings and export options', () => {
    expect(mergeAppSettings({}).documentStyle).toBe('default');
    expect(mergeAppSettings({}).studyHandwriting).toBe(true);
    expect(mergeAppSettings({ documentStyle: 'study', studyHandwriting: false })).toMatchObject({
      documentStyle: 'study',
      studyHandwriting: false
    });
    expect(mergeAppSettings({ documentStyle: 'bogus' as never }).documentStyle).toBe('default');
    const opts = normalizeExportOptions({ pdf: { docStyle: 'study' }, docx: { docStyle: 'nope' } });
    expect(opts.pdf.docStyle).toBe('study');
    expect(opts.docx.docStyle).toBe('current');
    expect(opts.html.docStyle).toBe('current');
    const next = applyDialogValues('html', DEFAULT_EXPORT_OPTIONS, {
      theme: 'light',
      embedFonts: true,
      docStyle: 'study'
    });
    expect(next.html.docStyle).toBe('study');
    expect(next.pdf).toEqual(DEFAULT_EXPORT_OPTIONS.pdf);
  });
});

describe('cover page', () => {
  it('reads `cover: true` front matter and splits the title on `|`', () => {
    const md =
      '---\ncover: true\neyebrow: 『책』 · 전 20장\ntitle: 케라스 딥러닝 | 완독 가이드\nsubtitle: 한 줄기로 엮었다.\n---\n';
    expect(frontMatterCover(md)).toEqual({
      eyebrow: '『책』 · 전 20장',
      title: '케라스 딥러닝 | 완독 가이드',
      subtitle: '한 줄기로 엮었다.'
    });
    expect(frontMatterCover('---\ntitle: x\n---\n')).toBeNull();
    // the PDF footer gets the title on one line
    expect(frontMatterTitle(md)).toBe('케라스 딥러닝 완독 가이드');
    expect(frontMatterTitle('# no front matter')).toBeNull();

    const el = document.createElement('div');
    renderCover(el, 'cover: true\ntitle: <b>A</b> | B');
    expect([...el.querySelectorAll('.pm-cover-title > span')].map((s) => s.textContent)).toEqual(['<b>A</b>', 'B']);
    expect(el.querySelector('b')).toBeNull();
    renderCover(el, 'title: no cover');
    expect(el.hidden).toBe(true);
    expect(el.childElementCount).toBe(0);
  });

  it('lifts the cover out of the front matter for export, and never leaks it into copies', () => {
    const html =
      '<div class="pm-front-matter-wrap"><div class="pm-cover"><div class="pm-cover-title"><span>T</span></div></div>' +
      '<div class="pm-front-matter-preview">cover: true</div></div><p>본문</p>';
    const root = document.createElement('div');
    root.innerHTML = html;
    liftCoverPage(root);
    expect(root.firstElementChild?.className).toBe('md-cover');
    expect(root.querySelector('.pm-front-matter-wrap .md-cover')).toBeNull();

    const dropped = document.createElement('div');
    dropped.innerHTML = html;
    liftCoverPage(dropped, false);
    expect(dropped.querySelector('.md-cover, .pm-cover')).toBeNull();

    // Copy as HTML / to Word: the editor-only cover is removed
    const copy = document.createElement('div');
    copy.innerHTML = html;
    cleanExportFragment(copy);
    expect(copy.querySelector('.pm-cover')).toBeNull();
  });
});

describe('study style in PDF and Word', () => {
  it('puts the title left and the page right in the PDF footer', () => {
    const t = headerFooterTemplates('pageNumber', 'Guide & co', 'study')!;
    expect(t.footerTemplate).toContain('justify-content:space-between');
    expect(t.footerTemplate).toContain('Guide &amp; co');
    expect(t.footerTemplate).toContain('totalPages');
    expect(headerFooterTemplates('pageNumber', 'x')!.footerTemplate).toContain('text-align:center');
    expect(headerFooterTemplates('none', 'x', 'study')).toBeNull();
  });

  it('carries label, heading and reference of a card into the export model', async () => {
    const doc = await buildExportDoc('> [!SUMMARY|정리 그림] 핵심 §1.3\n> 본문', 'd');
    expect(doc.blocks[0]).toMatchObject({
      type: 'callout',
      kind: 'SUMMARY',
      title: '정리 그림',
      heading: '핵심',
      reference: '§1.3'
    });
    const titled = await buildExportDoc('---\ntitle: 가 | 나\n---\n\n본문', 'd');
    expect(titled.meta.title).toBe('가 나');
  });

  const blocks: ExportBlock[] = [
    { type: 'heading', level: 2, id: 's', content: [{ type: 'text', text: '절' }] },
    {
      type: 'table',
      rows: [
        [
          {
            header: true,
            align: null,
            colspan: 1,
            rowspan: 1,
            blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'h' }] }]
          }
        ],
        [
          {
            header: false,
            align: null,
            colspan: 1,
            rowspan: 1,
            blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'c' }] }]
          }
        ]
      ]
    },
    {
      type: 'code',
      language: 'py',
      title: null,
      lineNumbers: false,
      start: 1,
      lines: [{ runs: [{ type: 'text', text: 'x' }], highlighted: false }]
    },
    {
      type: 'callout',
      kind: 'SUMMARY',
      title: '정리 그림',
      heading: '핵심',
      reference: '§1.3',
      blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'b' }] }]
    }
  ];

  const build = async (meta: ExportDoc['meta']) => {
    const buf = await buildDocx({ title: 'Doc', meta, blocks, footnotes: [] }, DEFAULT_EXPORT_OPTIONS.docx, {
      image: async () => null,
      rasterize: async () => new Uint8Array()
    });
    const files = unzipSync(buf);
    const all = Object.entries(files)
      .filter(([n]) => n.endsWith('.xml'))
      .map(([, d]) => strFromU8(d))
      .join('\n');
    return { document: strFromU8(files['word/document.xml']), all };
  };

  it('lays out the Word file in the study style only when asked', async () => {
    const study = await build({ docStyle: 'study', title: '가이드' });
    expect(study.document).toContain('■ ');
    expect(study.document).toContain('w:fill="E6F29B"');
    expect(study.all).toContain('w:color="3B5BDB"');
    expect(study.document).toContain('핵심');
    expect(study.document).toContain('§1.3');
    expect(study.all).toContain('가이드');

    const plain = await build({});
    expect(plain.document).not.toContain('■ ');
    expect(plain.document).toContain('w:fill="F2F2F2"');
    expect(plain.all).not.toContain('3B5BDB');
  });
});
