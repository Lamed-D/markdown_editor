import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildDocx, type DocxAssets } from '../src/main/export/docxBuilder';
import { DEFAULT_EXPORT_OPTIONS, type ExportDoc, type DocxExportOptions } from '../src/shared/exportModel';

// 1×1 transparent PNG
const PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64'
  )
);

const assets: DocxAssets = {
  image: async (src) => (src === 'missing.png' ? null : { data: PNG, type: 'png', width: 2000, height: 1000 }),
  rasterize: async () => PNG
};

const svg = (w: number, h: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}"/></svg>`;

async function build(doc: Partial<ExportDoc>, opts: Partial<DocxExportOptions> = {}) {
  const full: ExportDoc = { title: 'Doc', meta: {}, blocks: [], footnotes: [], ...doc };
  const buf = await buildDocx(full, { ...DEFAULT_EXPORT_OPTIONS.docx, ...opts }, assets);
  const files = unzipSync(buf);
  const text = (name: string) => (files[name] ? strFromU8(files[name]) : '');
  return { files, text, document: text('word/document.xml') };
}

describe('docx builder', () => {
  it('writes headings on Word heading styles with bookmarks and internal links', async () => {
    const { document } = await build({
      blocks: [
        { type: 'heading', level: 1, id: 'intro', content: [{ type: 'text', text: '소개' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'go', href: '#intro' }] }
      ]
    });
    expect(document).toContain('w:val="Heading1"');
    expect(document).toMatch(/<w:bookmarkStart[^>]*w:name="h_1"/);
    expect(document).toMatch(/<w:hyperlink[^>]*w:anchor="h_1"/);
  });

  it('sets latin and Korean fonts and the paper size', async () => {
    const { text } = await build({ blocks: [] }, { page: { ...DEFAULT_EXPORT_OPTIONS.docx.page, paper: 'B5' } });
    const styles = text('word/styles.xml');
    expect(styles).toContain('w:eastAsia="맑은 고딕"');
    expect(styles).toContain('w:ascii="Calibri"');
    expect(styles).toMatch(/w:eastAsia="ko-KR"/);
    const doc = text('word/document.xml');
    // B5 (JIS) 182 × 257 mm
    expect(doc).toMatch(/<w:pgSz[^>]*w:w="10318"[^>]*w:h="14570"/);
  });

  it('swaps the page for landscape', async () => {
    const { document } = await build(
      { blocks: [] },
      { page: { ...DEFAULT_EXPORT_OPTIONS.docx.page, orientation: 'landscape' } }
    );
    const m = /<w:pgSz[^>]*w:w="(\d+)"[^>]*w:h="(\d+)"/.exec(document);
    expect(m).toBeTruthy();
    expect(Number(m![1])).toBeGreaterThan(Number(m![2]));
    expect(document).toContain('w:orient="landscape"');
  });

  it('writes lists on numbering definitions with restarts and task check boxes', async () => {
    const { document, text } = await build({
      blocks: [
        {
          type: 'list',
          ordered: true,
          start: 3,
          tight: true,
          items: [
            { checked: null, blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] },
            {
              checked: null,
              blocks: [
                { type: 'paragraph', content: [{ type: 'text', text: 'two' }] },
                {
                  type: 'list',
                  ordered: false,
                  start: 1,
                  tight: true,
                  items: [{ checked: null, blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'n' }] }] }]
                }
              ]
            }
          ]
        },
        {
          type: 'list',
          ordered: false,
          start: 1,
          tight: true,
          items: [
            { checked: true, blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'done' }] }] },
            { checked: false, blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'todo' }] }] }
          ]
        }
      ]
    });
    expect(document).toContain('<w:numPr>');
    expect(document).toMatch(/<w:ilvl w:val="1"\/>/);
    const numbering = text('word/numbering.xml');
    expect(numbering).toMatch(/<w:start w:val="3"\/>/);
    expect(numbering).toContain('w:val="decimal"');
    expect(document).toContain('w14:checkbox');
    expect(document).toMatch(/<w14:checked w14:val="1"\/>/);
  });

  it('writes tables with a repeating header row and aligned cells', async () => {
    const { document } = await build({
      blocks: [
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
              },
              {
                header: true,
                align: 'right',
                colspan: 1,
                rowspan: 1,
                blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'n' }] }]
              }
            ],
            [
              {
                header: false,
                align: null,
                colspan: 1,
                rowspan: 1,
                blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }]
              },
              {
                header: false,
                align: 'right',
                colspan: 1,
                rowspan: 1,
                blocks: [{ type: 'paragraph', content: [{ type: 'text', text: '1' }] }]
              }
            ]
          ]
        }
      ]
    });
    expect(document).toContain('<w:tblHeader/>');
    expect(document).toMatch(/<w:jc w:val="right"\/>/);
    expect(document).toContain('w:fill="F2F2F2"');
  });

  it('writes coloured code lines, line numbers and highlighted lines', async () => {
    const { document, text } = await build({
      blocks: [
        {
          type: 'code',
          language: 'js',
          title: 'a.js',
          lineNumbers: true,
          start: 9,
          lines: [
            {
              runs: [
                { type: 'text', text: 'const', color: '#770088' },
                { type: 'text', text: '  x' }
              ],
              highlighted: false
            },
            { runs: [{ type: 'text', text: '\treturn' }], highlighted: true }
          ]
        }
      ]
    });
    expect(document).toContain('w:val="Code"');
    expect(document).toContain('w:val="CodeTitle"');
    expect(document).toContain('<w:color w:val="770088"/>');
    expect(document).toContain(' 9  ');
    expect(document).toContain('10  ');
    expect(document).toContain('w:fill="FFF5B1"');
    expect(document).toContain('    return');
    expect(text('word/styles.xml')).toContain('w:ascii="Consolas"');
  });

  it('writes footnotes, highlight, links and the table of contents', async () => {
    const { document, text, files } = await build({
      blocks: [
        { type: 'toc', title: '목차', entries: [{ level: 1, id: 'a', text: 'A' }] },
        { type: 'heading', level: 1, id: 'a', content: [{ type: 'text', text: 'A' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'mark', highlight: true },
            { type: 'footnoteRef', label: 'n' },
            { type: 'text', text: 'site', href: 'https://example.com/?a=1&b=2' }
          ]
        }
      ],
      footnotes: [{ label: 'n', content: [{ type: 'text', text: 'note body' }] }]
    });
    expect(document).toContain('<w:highlight w:val="yellow"/>');
    expect(document).toContain('<w:footnoteReference w:id="1"/>');
    expect(text('word/footnotes.xml')).toContain('note body');
    expect(document).toMatch(/TOC \\h \\o/);
    // Page numbers are written (estimated), so Word does not ask to update fields.
    expect(document).toMatch(/PAGEREF _Toc1 \\h<\/w:instrText>[\s\S]*?<w:t[^>]*>1<\/w:t>/);
    expect(document).not.toContain('w:dirty="true"');
    expect(text('word/_rels/document.xml.rels')).toContain('https://example.com/?a=1&amp;b=2');
    expect(Object.keys(files).length).toBeGreaterThan(5);
  });

  it('embeds images scaled to the text column, SVG math with a PNG fallback, and placeholders', async () => {
    const { document, files } = await build({
      blocks: [
        { type: 'paragraph', align: 'center', content: [{ type: 'image', image: { src: 'big.png', alt: 'big' } }] },
        { type: 'paragraph', content: [{ type: 'image', image: { src: 'missing.png', alt: 'gone' } }] },
        { type: 'math', tex: 'x', graphic: { svg: svg(80, 20), width: 80, height: 20, alt: 'x' } },
        {
          type: 'diagram',
          language: 'mermaid',
          source: 'graph TD',
          graphic: { svg: svg(300, 100), width: 300, height: 100, alt: 'graph TD', rasterOnly: true }
        }
      ]
    });
    const media = Object.keys(files).filter((f) => f.startsWith('word/media/'));
    expect(media.some((f) => f.endsWith('.svg'))).toBe(true);
    expect(media.some((f) => f.endsWith('.png'))).toBe(true);
    expect(document).toContain('asvg:svgBlip');
    expect(document).toContain('[gone]');
    // A4 normal margins: 159.2 mm text column = 601.7px → 5730... EMU per px 9525
    const extents = [...document.matchAll(/<wp:extent cx="(\d+)"/g)].map((m) => Number(m[1]) / 9525);
    expect(Math.max(...extents)).toBeLessThanOrEqual(602);
    expect(document).toContain('descr="x"');
  });

  it('writes the document properties and a page-number footer', async () => {
    const { text } = await build({ meta: { title: '보고서', author: 'Kim' }, blocks: [] });
    expect(text('docProps/core.xml')).toContain('보고서');
    expect(text('docProps/core.xml')).toContain('Kim');
    const footer = Object.keys(
      unzipSync(
        await buildDocx({ title: 'x', meta: {}, blocks: [], footnotes: [] }, DEFAULT_EXPORT_OPTIONS.docx, assets)
      )
    ).find((f) => f.startsWith('word/footer'));
    expect(footer).toBeTruthy();
  });

  it('produces well-formed XML in every part', async () => {
    const { files } = await build({
      blocks: [
        { type: 'paragraph', content: [{ type: 'text', text: 'a < b & "c"' }] },
        {
          type: 'callout',
          kind: 'WARNING',
          title: '주의',
          blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }]
        },
        { type: 'quote', blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'q' }] }] },
        { type: 'hr' },
        { type: 'pageBreak' }
      ]
    });
    for (const [name, data] of Object.entries(files)) {
      if (!/\.(xml|rels)$/.test(name)) continue;
      const parsed = new DOMParser().parseFromString(strFromU8(data), 'application/xml');
      expect(parsed.getElementsByTagName('parsererror').length, name).toBe(0);
    }
  });
});
