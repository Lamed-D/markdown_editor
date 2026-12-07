import { describe, expect, it } from 'vitest';
import {
  absolutizeCssUrls,
  cleanExportFragment,
  linkExportFragment,
  unicodeRangeHits
} from '../src/renderer/app/exportHtml';
import { headerFooterTemplates, printOptions } from '../src/main/export/pdfExport';
import { DEFAULT_EXPORT_OPTIONS, type PdfExportOptions } from '../src/shared/exportModel';
import { applyDialogValues } from '../src/renderer/app/exportDialog';
import { migrateExportOptions, mergeAppSettings } from '../src/shared/settings';

function fragment(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
}

describe('HTML export', () => {
  it('colours code from the model and keeps highlighted lines', () => {
    const root = fragment(
      '<pre class="pm-block pm-fences" data-language="js" data-meta="{2}"><div class="cm-line">x</div></pre>'
    );
    cleanExportFragment(root, {
      codeBlocks: [
        {
          language: 'js',
          source: 'const a\nb',
          lines: [
            {
              runs: [
                { type: 'text', text: 'const', color: '#770088', cssColor: 'var(--cm-keyword, #770088)' },
                { type: 'text', text: ' a' }
              ],
              highlighted: false
            },
            { runs: [{ type: 'text', text: '<b>' }], highlighted: true }
          ]
        }
      ]
    });
    const pre = root.querySelector('pre')!;
    expect(pre.querySelector('span[style*="--cm-keyword"]')?.textContent).toBe('const');
    expect(pre.querySelector('.line.highlighted')?.textContent).toBe('<b>');
    expect(pre.textContent).toBe('const a\n<b>');
  });

  it('falls back to the screen text when the model does not line up', () => {
    const root = fragment('<pre class="pm-fences" data-language="js"><div class="cm-line">shown</div></pre>');
    cleanExportFragment(root, { codeBlocks: [] });
    expect(root.querySelector('code')?.textContent).toBe('shown');
  });

  it('links headings, the table of contents and footnotes, and marks page breaks', () => {
    const root = fragment(
      [
        '<div class="pm-toc-box"><ul><li><button>Intro</button></li></ul></div>',
        '<h1>Intro</h1><h2>세부 사항</h2><h1>Intro</h1>',
        '<p>text<sup class="pm-footnote-ref" data-footnote-ref="1">[1]</sup></p>',
        '<div class="pm-footnote-def" data-footnote-def="1">note</div>',
        '<div class="pm-html-block" data-html="&lt;!-- pagebreak --&gt;"></div>',
        '<p>\\newpage</p>'
      ].join('')
    );
    linkExportFragment(root);
    expect([...root.querySelectorAll('h1,h2')].map((h) => h.id)).toEqual(['intro', '세부-사항', 'intro-1']);
    const links = [...root.querySelectorAll('nav.md-toc a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['#intro', `#${encodeURIComponent('세부-사항')}`, '#intro-1']);
    expect(root.querySelector('sup a')?.getAttribute('href')).toBe('#fn-1');
    expect(root.querySelector('#fn-1 a.md-footnote-back')?.getAttribute('href')).toBe('#fnref-1');
    expect(root.querySelectorAll('.md-page-break').length).toBe(2);
  });

  it('resolves stylesheet URLs and picks font faces by unicode range', () => {
    expect(absolutizeCssUrls('src:url(./f.woff2)', 'file:///app/assets/index.css')).toBe(
      'src:url(file:///app/assets/f.woff2)'
    );
    expect(absolutizeCssUrls('url("data:x")', 'file:///a/')).toBe('url("data:x")');
    const latin = new Set([0x41]);
    const hangul = new Set([0xac00]);
    expect(unicodeRangeHits('U+0000-00FF, U+0131', latin)).toBe(true);
    expect(unicodeRangeHits('U+0000-00FF', hangul)).toBe(false);
    expect(unicodeRangeHits('U+4??', new Set([0x4aa]))).toBe(true);
    expect(unicodeRangeHits(null, hangul)).toBe(true);
  });
});

describe('PDF export options', () => {
  const pdf = (over: Partial<PdfExportOptions> = {}): PdfExportOptions => ({ ...DEFAULT_EXPORT_OPTIONS.pdf, ...over });

  it('converts paper and margins to inches with orientation applied', () => {
    const a4 = printOptions(pdf({ page: { ...pdf().page, margins: 'narrow' }, headerFooter: 'none' }), 'Doc');
    expect(a4.pageSize).toEqual({ width: 8.268, height: 11.693 });
    expect(a4.margins).toEqual({ top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 });
    expect(a4.displayHeaderFooter).toBe(false);
    const land = printOptions(pdf({ page: { ...pdf().page, paper: 'B5', orientation: 'landscape' } }), 'Doc');
    expect(land.pageSize).toEqual({ width: 10.118, height: 7.165 });
    expect(land.landscape).toBe(false);
  });

  it('keeps room for the header and footer and scales', () => {
    const o = printOptions(
      pdf({
        page: { ...pdf().page, margins: 'custom', customMarginsMm: { top: 2, right: 5, bottom: 2, left: 5 } },
        scale: 80
      }),
      'Doc'
    );
    expect(o.margins?.top).toBeCloseTo(10 / 25.4, 2);
    expect(o.scale).toBe(0.8);
    expect(o.displayHeaderFooter).toBe(true);
    expect(o.footerTemplate).toContain('pageNumber');
  });

  it('escapes the title in the header', () => {
    expect(headerFooterTemplates('titleAndPage', '<a & b>')?.headerTemplate).toContain('&lt;a &amp; b&gt;');
    expect(headerFooterTemplates('none', 'x')).toBeNull();
  });
});

describe('export options in settings and the dialog', () => {
  it('seeds the PDF paper from the old page-size setting', () => {
    expect(migrateExportOptions(undefined, 'Letter').pdf.page.paper).toBe('Letter');
    expect(mergeAppSettings({ pdfPageSize: 'A3' }).exportOptions.pdf.page.paper).toBe('A3');
    expect(mergeAppSettings({ lastExport: 'docx' }).lastExport).toBe('docx');
    expect(mergeAppSettings({ lastExport: 'exe' as never }).lastExport).toBe('');
  });

  it('applies dialog values for one format only', () => {
    const base = DEFAULT_EXPORT_OPTIONS;
    const next = applyDialogValues('pdf', base, {
      paper: 'custom',
      customWidthMm: '100',
      customHeightMm: '150',
      orientation: 'landscape',
      margins: 'custom',
      mTop: '5',
      mBottom: '5',
      mLeft: '7',
      mRight: '7',
      scale: '90',
      headerFooter: 'titleAndPage',
      theme: 'current',
      printBackground: false,
      h1PageBreak: true
    });
    expect(next.pdf.page).toMatchObject({ paper: 'custom', customWidthMm: 100, orientation: 'landscape' });
    expect(next.pdf.page.customMarginsMm).toEqual({ top: 5, bottom: 5, left: 7, right: 7 });
    expect(next.pdf).toMatchObject({ scale: 90, headerFooter: 'titleAndPage', h1PageBreak: true });
    expect(next.docx).toEqual(base.docx);
  });
});
