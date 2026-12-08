/**
 * @fileoverview Writes an editable Word document from the renderer's {@link ExportDoc}.
 *
 * Everything is native Word content on Word's own styles: headings are Heading 1–6 (navigation
 * pane, table of contents), lists use real numbering definitions, tables are Word tables with a
 * repeating header row, footnotes are Word footnotes, `[toc]` is a Table of Contents field, task
 * items are check box content controls. Only code keeps the editor's colours (per-token runs on a
 * `Code` paragraph style); math and diagrams are pictures (SVG with a PNG fallback).
 *
 * The builder does no I/O: images are fetched and SVGs rasterized through {@link DocxAssets}, so
 * tests can run it in Node with stubs.
 */
import {
  AlignmentType,
  Bookmark,
  BorderStyle,
  CheckBox,
  convertMillimetersToTwip,
  Document,
  ExternalHyperlink,
  Footer,
  FootnoteReferenceRun,
  HeadingLevel,
  ImageRun,
  InternalHyperlink,
  LevelFormat,
  type ILevelsOptions,
  type IParagraphOptions,
  type IRunOptions,
  Packer,
  PageNumber,
  PageOrientation,
  Paragraph,
  type ParagraphChild,
  ShadingType,
  Tab,
  Table,
  TableCell,
  TableOfContents,
  TableRow,
  TabStopType,
  TextRun,
  WidthType
} from 'docx';
import { estimatePageNumbers } from 'docx/layout';
import {
  contentWidthMm,
  pageMarginsMm,
  pageSizeMm,
  type BlockAlign,
  type DocxExportOptions,
  type ExportBlock,
  type ExportDoc,
  type ExportGraphic,
  type ExportImage,
  type ExportInline,
  type ExportTextRun
} from '../../shared/exportModel';

export type DocxImageType = 'png' | 'jpg' | 'gif' | 'bmp' | 'svg';

export interface LoadedImage {
  data: Uint8Array;
  type: DocxImageType;
  /** Natural size in CSS pixels. */
  width: number;
  height: number;
  /** PNG rendering, required when `type` is 'svg'. */
  fallback?: Uint8Array;
}

export interface DocxAssets {
  /** Loads an image referenced by the document (null = leave a text placeholder). */
  image(src: string): Promise<LoadedImage | null>;
  /** Renders an SVG to PNG (at about twice its CSS pixel size). */
  rasterize(svg: string, width: number, height: number): Promise<Uint8Array | null>;
}

type Child = Paragraph | Table | TableOfContents;

const MM_PER_PX = 25.4 / 96;
const TWIP_PER_PX = 15;

/** GitHub alert colours (and the study-note kinds): [accent, background]. */
const CALLOUT_COLORS: Record<string, [string, string]> = {
  NOTE: ['0969DA', 'EEF6FF'],
  TIP: ['1A7F37', 'EEFBF1'],
  IMPORTANT: ['8250DF', 'F7F0FF'],
  WARNING: ['9A6700', 'FFF8E1'],
  CAUTION: ['CF222E', 'FFEFEF'],
  SUMMARY: ['4D7C0F', 'F5FAE6'],
  MEMO: ['BE185D', 'FDF0F6'],
  CHECK: ['C2410C', 'FFF4E8'],
  QUESTION: ['364FC7', 'EEF2FD']
};

/**
 * Study document style (`meta.docStyle === 'study'`), as close as Word allows to the page look:
 * orange square before section headings, lime table heads, a blue rule left of code, cards with
 * a shaded badge. Everything else stays as in the default style.
 */
const STUDY = {
  ink: '1F2328',
  marker: 'FFB978',
  lime: 'E6F29B',
  rule: '3B5BDB',
  codeBg: 'F5F6F8',
  inlineCode: 'EAF0FD',
  tableBorder: 'E3E5E8',
  cardBorder: 'E3E5E8'
} as const;

/** Study cards: [left rule, background, badge fill]. */
const STUDY_CALLOUT_COLORS: Record<string, [string, string, string]> = {
  SUMMARY: [STUDY.cardBorder, 'FFFFFF', STUDY.lime],
  MEMO: [STUDY.cardBorder, 'FFFFFF', 'FBD5D5'],
  CHECK: ['FF9F43', 'FFF4E8', 'FFCB99'],
  QUESTION: [STUDY.rule, 'E8EEFC', 'FFFFFF']
};

const BULLETS = ['•', '◦', '▪'];
const ORDERED_FORMATS = [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN] as const;

/** Indent of list level `level` (0-based) in twips: text starts here, the marker hangs before it. */
const listIndent = (level: number) => 360 + 360 * (level + 1);
const HANGING = 360;

function alignment(align: BlockAlign | null | undefined) {
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right') return AlignmentType.RIGHT;
  if (align === 'left') return AlignmentType.LEFT;
  return undefined;
}

function hex(color: string | undefined): string | undefined {
  return color ? color.replace(/^#/, '').toUpperCase() : undefined;
}

function decodeBase64(b64: string): Uint8Array {
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

interface BlockContext {
  /** Left indent in twips added to every paragraph (list item bodies, quotes). */
  indent: number;
  /** Paragraph style for plain paragraphs. */
  style?: string;
  /** Width available in CSS pixels (pictures are scaled down to it). */
  widthPx: number;
  /** Nesting depth of lists (0 = top level). */
  listDepth: number;
  /** Paragraphs in tight lists have no space after. */
  tight?: boolean;
  /** Alignment of plain paragraphs (table column alignment). */
  align?: BlockAlign;
}

class DocxWriter {
  private readonly bookmarks = new Map<string, string>();
  private readonly footnoteIds = new Map<string, number>();
  private readonly numbering = new Map<string, ILevelsOptions[]>();
  private listInstance = 0;
  private readonly contentPx: number;
  private readonly bodyPx: number;
  /** Study document style: see {@link STUDY}. */
  private readonly study: boolean;

  constructor(
    private readonly doc: ExportDoc,
    private readonly opts: DocxExportOptions,
    private readonly assets: DocxAssets
  ) {
    this.study = doc.meta.docStyle === 'study';
    this.contentPx = contentWidthMm(opts.page) / MM_PER_PX;
    this.bodyPx = (opts.fontSize * 96) / 72;
    doc.footnotes.forEach((f, i) => this.footnoteIds.set(f.label, i + 1));
    let n = 0;
    const visit = (blocks: ExportBlock[]) => {
      for (const b of blocks) {
        if (b.type === 'heading' && !this.bookmarks.has(b.id)) this.bookmarks.set(b.id, `h_${++n}`);
        if (b.type === 'list') b.items.forEach((i) => visit(i.blocks));
        if (b.type === 'quote' || b.type === 'callout') visit(b.blocks);
        if (b.type === 'table') b.rows.forEach((r) => r.forEach((c) => visit(c.blocks)));
      }
    };
    visit(doc.blocks);
  }

  // -------------------------------------------------------------------------
  // Inline content
  // -------------------------------------------------------------------------

  private runOptions(run: ExportTextRun): IRunOptions {
    return {
      text: run.text.replace(/\t/g, '    '),
      bold: run.bold || run.bolder || undefined,
      italics: run.italic || run.slanted || undefined,
      underline: run.underline ? {} : undefined,
      strike: run.strike || undefined,
      highlight: run.highlight ? 'yellow' : undefined,
      superScript: run.sup || undefined,
      subScript: run.sub || undefined,
      color: hex(run.color),
      style: run.code ? 'CodeChar' : undefined
    };
  }

  private async inline(content: ExportInline[], widthPx: number): Promise<ParagraphChild[]> {
    const out: ParagraphChild[] = [];
    for (const item of content) {
      switch (item.type) {
        case 'text': {
          if (item.href) {
            const children = [new TextRun({ ...this.runOptions(item), style: 'Hyperlink' })];
            if (item.href.startsWith('#')) {
              const anchor = this.bookmarks.get(decodeURIComponent(item.href.slice(1)));
              out.push(anchor ? new InternalHyperlink({ anchor, children }) : new TextRun(this.runOptions(item)));
            } else {
              out.push(new ExternalHyperlink({ link: item.href, children }));
            }
          } else {
            out.push(new TextRun(this.runOptions(item)));
          }
          break;
        }
        case 'break':
          out.push(new TextRun({ break: 1 }));
          break;
        case 'footnoteRef': {
          const id = this.footnoteIds.get(item.label);
          out.push(id ? new FootnoteReferenceRun(id) : new TextRun(`[^${item.label}]`));
          break;
        }
        case 'image':
          out.push(await this.image(item.image, widthPx));
          break;
        case 'math':
          out.push(await this.graphic(item.graphic, widthPx, this.bodyPx / 16, true));
          break;
      }
    }
    return out;
  }

  private async image(image: ExportImage, maxWidthPx: number): Promise<ParagraphChild> {
    const loaded = await this.assets.image(image.src).catch(() => null);
    if (!loaded) return new TextRun({ text: `[${image.alt || image.src}]`, color: '808080' });
    let width = loaded.width;
    if (image.widthPx) width = image.widthPx;
    else if (image.widthPercent) width = (maxWidthPx * image.widthPercent) / 100;
    else if (image.zoom) width = loaded.width * image.zoom;
    width = Math.min(width, maxWidthPx);
    let height = loaded.height * (width / loaded.width);
    const maxHeight = (pageSizeMm(this.opts.page).height - 60) / MM_PER_PX;
    if (height > maxHeight) {
      width *= maxHeight / height;
      height = maxHeight;
    }
    const transformation = { width: Math.round(width), height: Math.round(height) };
    const altText = { name: image.alt || 'image', description: image.alt, title: image.title ?? image.alt };
    if (loaded.type === 'svg') {
      if (!loaded.fallback) return new TextRun(`[${image.alt || image.src}]`);
      return new ImageRun({
        type: 'svg',
        data: loaded.data,
        fallback: { type: 'png', data: loaded.fallback },
        transformation,
        altText
      });
    }
    return new ImageRun({ type: loaded.type, data: loaded.data, transformation, altText });
  }

  /** A math formula or diagram picture; `scale` maps the 16px measuring size to the body size. */
  private async graphic(
    graphic: ExportGraphic,
    maxWidthPx: number,
    scale: number,
    inline: boolean
  ): Promise<ParagraphChild> {
    let width = graphic.width * scale;
    let height = graphic.height * scale;
    if (width > maxWidthPx) {
      height *= maxWidthPx / width;
      width = maxWidthPx;
    }
    const png = graphic.png
      ? decodeBase64(graphic.png)
      : await this.assets.rasterize(graphic.svg, graphic.width, graphic.height).catch(() => null);
    if (!png) return new TextRun({ text: graphic.alt, style: 'CodeChar' });
    const transformation = { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
    const altText = { name: inline ? 'math' : 'figure', description: graphic.alt, title: graphic.alt.slice(0, 200) };
    // Lower inline math so its baseline sits on the text's baseline.
    const run =
      inline && graphic.descent
        ? { position: `-${Math.round(graphic.descent * scale * 0.75 * 10) / 10}pt` as const }
        : undefined;
    if (graphic.rasterOnly) return new ImageRun({ type: 'png', data: png, transformation, altText, run });
    return new ImageRun({
      type: 'svg',
      data: Buffer.from(graphic.svg, 'utf8'),
      fallback: { type: 'png', data: png },
      transformation,
      altText,
      run
    });
  }

  // -------------------------------------------------------------------------
  // Blocks
  // -------------------------------------------------------------------------

  private paragraphOptions(ctx: BlockContext, extra: IParagraphOptions = {}): IParagraphOptions {
    return {
      style: ctx.style,
      ...(ctx.indent ? { indent: { left: ctx.indent } } : {}),
      ...(ctx.tight ? { spacing: { after: 0 } } : {}),
      ...extra
    };
  }

  async blocks(blocks: ExportBlock[], ctx: BlockContext): Promise<Child[]> {
    const out: Child[] = [];
    for (const block of blocks) out.push(...(await this.block(block, ctx)));
    return out;
  }

  private async block(block: ExportBlock, ctx: BlockContext): Promise<Child[]> {
    switch (block.type) {
      case 'heading': {
        const level = [
          HeadingLevel.HEADING_1,
          HeadingLevel.HEADING_2,
          HeadingLevel.HEADING_3,
          HeadingLevel.HEADING_4,
          HeadingLevel.HEADING_5,
          HeadingLevel.HEADING_6
        ][block.level - 1];
        const children = await this.inline(block.content, ctx.widthPx);
        // Study style: the orange square marker in front of section headings
        if (this.study && block.level === 2) children.unshift(new TextRun({ text: '■ ', color: STUDY.marker }));
        const id = this.bookmarks.get(block.id);
        return [
          new Paragraph({
            heading: level,
            children: id ? [new Bookmark({ id, children })] : children
          })
        ];
      }
      case 'paragraph':
        return [
          new Paragraph(
            this.paragraphOptions(ctx, {
              alignment: alignment(block.align ?? ctx.align),
              children: await this.inline(block.content, ctx.widthPx)
            })
          )
        ];
      case 'list':
        return this.list(block, ctx);
      case 'table':
        return [await this.table(block, ctx)];
      case 'code':
        return this.code(block, ctx);
      case 'quote':
        return this.blocks(block.blocks, { ...ctx, style: 'Quote', indent: ctx.indent });
      case 'callout':
        return [await this.callout(block, ctx)];
      case 'hr':
        return [new Paragraph(this.paragraphOptions(ctx, { thematicBreak: true, children: [] }))];
      case 'toc':
        return [
          new Paragraph({ style: 'TOCHeading', children: [new TextRun(block.title)] }),
          new TableOfContents(block.title, { hyperlink: true, headingStyleRange: '1-3' })
        ];
      case 'math':
      case 'diagram': {
        if (!block.graphic) {
          const source = block.type === 'math' ? block.tex : block.source;
          return source.split('\n').map((line) => new Paragraph({ style: 'Code', children: [new TextRun(line)] }));
        }
        const scale = block.type === 'math' ? this.bodyPx / 16 : 1;
        return [
          new Paragraph(
            this.paragraphOptions(ctx, {
              style: undefined,
              alignment: AlignmentType.CENTER,
              keepLines: true,
              children: [await this.graphic(block.graphic, ctx.widthPx, scale, false)]
            })
          )
        ];
      }
      case 'pageBreak':
        return [new Paragraph({ pageBreakBefore: true, children: [] })];
    }
  }

  private numberingRef(ordered: boolean, start: number): string {
    const ref = ordered ? `ol-${start}` : 'ul';
    if (!this.numbering.has(ref)) {
      const levels: ILevelsOptions[] = [];
      for (let level = 0; level < 9; level++) {
        const indent = { left: listIndent(level), hanging: HANGING };
        levels.push(
          ordered
            ? {
                level,
                format: ORDERED_FORMATS[level % 3],
                text: `%${level + 1}.`,
                start: level === 0 ? start : 1,
                alignment: AlignmentType.LEFT,
                style: { paragraph: { indent } }
              }
            : {
                level,
                format: LevelFormat.BULLET,
                text: BULLETS[level % 3],
                alignment: AlignmentType.LEFT,
                style: { paragraph: { indent } }
              }
        );
      }
      this.numbering.set(ref, levels);
    }
    return ref;
  }

  private async list(block: Extract<ExportBlock, { type: 'list' }>, ctx: BlockContext): Promise<Child[]> {
    const ref = this.numberingRef(block.ordered, block.start);
    const instance = ++this.listInstance;
    const level = Math.min(8, ctx.listDepth);
    const textIndent = listIndent(level);
    const out: Child[] = [];
    for (let i = 0; i < block.items.length; i++) {
      const item = block.items[i];
      const last = i === block.items.length - 1;
      const inner: BlockContext = {
        indent: textIndent,
        widthPx: Math.max(120, this.contentPx - textIndent / TWIP_PER_PX),
        listDepth: ctx.listDepth + 1,
        tight: block.tight
      };
      const [first, ...rest] = item.blocks;
      const spacing = { after: block.tight && !last ? 0 : 120 };
      if (first?.type === 'paragraph' || !first) {
        const children = first ? await this.inline(first.content, inner.widthPx) : [];
        if (item.checked !== null) {
          out.push(
            new Paragraph({
              indent: { left: textIndent, hanging: HANGING },
              spacing,
              children: [
                new CheckBox({
                  checked: item.checked,
                  checkedState: { value: '2612', font: 'MS Gothic' },
                  uncheckedState: { value: '2610', font: 'MS Gothic' }
                }),
                new TextRun({ text: '\t' }),
                ...children
              ],
              tabStops: [{ type: 'left', position: textIndent }]
            })
          );
        } else {
          out.push(new Paragraph({ numbering: { reference: ref, level, instance }, spacing, children }));
        }
        out.push(...(await this.blocks(rest, inner)));
      } else {
        // Item that starts with a non-paragraph block: an empty numbered line, then the block.
        out.push(
          new Paragraph({ numbering: { reference: ref, level, instance }, spacing: { after: 0 }, children: [] })
        );
        out.push(...(await this.blocks(item.blocks, inner)));
      }
    }
    return out;
  }

  private async table(block: Extract<ExportBlock, { type: 'table' }>, ctx: BlockContext): Promise<Table> {
    const columns = Math.max(1, ...block.rows.map((r) => r.reduce((n, c) => n + c.colspan, 0)));
    const totalTwips = Math.round((ctx.widthPx - ctx.indent / TWIP_PER_PX) * TWIP_PER_PX);
    const colTwips = Math.floor(totalTwips / columns);
    const border = { style: BorderStyle.SINGLE, size: 4, color: this.study ? STUDY.tableBorder : 'BFBFBF' };
    const headFill = this.study ? STUDY.lime : 'F2F2F2';
    const rows: TableRow[] = [];
    let headerRun = true;
    for (const row of block.rows) {
      const isHeader = row.length > 0 && row.every((c) => c.header);
      headerRun = headerRun && isHeader;
      const cells: TableCell[] = [];
      for (const cell of row) {
        const cellPx = (colTwips * cell.colspan) / TWIP_PER_PX - 16;
        const cellCtx: BlockContext = { indent: 0, widthPx: Math.max(40, cellPx), listDepth: 0, tight: true };
        let children = await this.blocks(cell.blocks, { ...cellCtx, align: cell.align ?? undefined });
        if (children.length === 0) children = [new Paragraph({ children: [] })];
        cells.push(
          new TableCell({
            children: children as (Paragraph | Table)[],
            columnSpan: cell.colspan > 1 ? cell.colspan : undefined,
            rowSpan: cell.rowspan > 1 ? cell.rowspan : undefined,
            width: { size: colTwips * cell.colspan, type: WidthType.DXA },
            shading: cell.header ? { type: ShadingType.CLEAR, fill: headFill, color: 'auto' } : undefined,
            margins: this.study
              ? { top: 100, bottom: 100, left: 160, right: 160 }
              : { top: 60, bottom: 60, left: 100, right: 100 }
          })
        );
      }
      rows.push(new TableRow({ children: cells, tableHeader: headerRun && isHeader, cantSplit: true }));
    }
    return new Table({
      rows,
      width: { size: totalTwips, type: WidthType.DXA },
      columnWidths: new Array(columns).fill(colTwips),
      indent: ctx.indent ? { size: ctx.indent, type: WidthType.DXA } : undefined,
      borders: {
        top: border,
        bottom: border,
        left: border,
        right: border,
        insideHorizontal: border,
        insideVertical: border
      }
    });
  }

  private async code(block: Extract<ExportBlock, { type: 'code' }>, ctx: BlockContext): Promise<Child[]> {
    const out: Child[] = [];
    if (block.title) {
      out.push(
        new Paragraph({
          style: 'CodeTitle',
          indent: ctx.indent ? { left: ctx.indent } : undefined,
          children: [new TextRun(block.title)]
        })
      );
    }
    const lines = block.lines.length ? block.lines : [{ runs: [], highlighted: false }];
    const digits = String(block.start + lines.length - 1).length;
    const keep = lines.length <= 20;
    lines.forEach((line, i) => {
      const children: TextRun[] = [];
      if (block.lineNumbers) {
        children.push(new TextRun({ text: `${String(block.start + i).padStart(digits, ' ')}  `, color: '8C959F' }));
      }
      for (const run of line.runs) children.push(new TextRun(this.runOptions(run)));
      out.push(
        new Paragraph({
          style: 'Code',
          indent: ctx.indent ? { left: ctx.indent } : undefined,
          keepNext: keep && i < lines.length - 1 ? true : undefined,
          keepLines: true,
          shading: line.highlighted ? { type: ShadingType.CLEAR, fill: 'FFF5B1', color: 'auto' } : undefined,
          children
        })
      );
    });
    return out;
  }

  private async callout(block: Extract<ExportBlock, { type: 'callout' }>, ctx: BlockContext): Promise<Table> {
    let [accent, background] = CALLOUT_COLORS[block.kind] ?? CALLOUT_COLORS.NOTE;
    const studyCard = this.study ? STUDY_CALLOUT_COLORS[block.kind] : undefined;
    if (studyCard) [accent, background] = studyCard;
    const widthTwips = Math.round(ctx.widthPx * TWIP_PER_PX - ctx.indent);
    const cellMargin = 200;
    const small = Math.round(this.opts.fontSize * 2 * 0.8);
    // Head line: badge, card title, and the `§` reference against a right tab stop
    const head: TextRun[] = [
      studyCard
        ? new TextRun({
            text: ` ${block.title} `,
            bold: true,
            size: small,
            shading: { type: ShadingType.CLEAR, fill: studyCard[2], color: 'auto' }
          })
        : new TextRun({ text: block.title, bold: true, color: accent })
    ];
    if (block.heading) head.push(new TextRun({ text: `  ${block.heading}`, bold: true, color: STUDY.ink }));
    if (block.reference) {
      head.push(new TextRun({ children: [new Tab(), block.reference], color: '8C959F', size: small }));
    }
    const inner: BlockContext = { indent: 0, widthPx: ctx.widthPx - 40, listDepth: 0 };
    const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
    const body = await this.blocks(block.blocks, inner);
    return new Table({
      width: { size: widthTwips, type: WidthType.DXA },
      columnWidths: [widthTwips],
      indent: ctx.indent ? { size: ctx.indent, type: WidthType.DXA } : undefined,
      borders: {
        top: none,
        bottom: none,
        right: none,
        insideHorizontal: none,
        insideVertical: none,
        left: { style: BorderStyle.SINGLE, size: 24, color: accent }
      },
      rows: [
        new TableRow({
          cantSplit: false,
          children: [
            new TableCell({
              width: { size: widthTwips, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: background, color: 'auto' },
              margins: { top: 100, bottom: 100, left: cellMargin, right: cellMargin },
              children: [
                new Paragraph({
                  keepNext: true,
                  spacing: { after: 60 },
                  tabStops: block.reference
                    ? [{ type: TabStopType.RIGHT, position: Math.max(0, widthTwips - 2 * cellMargin) }]
                    : undefined,
                  children: head
                }),
                ...(body as (Paragraph | Table)[])
              ]
            })
          ]
        })
      ]
    });
  }

  // -------------------------------------------------------------------------
  // Document
  // -------------------------------------------------------------------------

  async build(): Promise<Uint8Array> {
    const o = this.opts;
    const ctx: BlockContext = { indent: 0, widthPx: this.contentPx, listDepth: 0 };
    const body = await this.blocks(this.doc.blocks, ctx);

    const footnotes: Record<string, { children: Paragraph[] }> = {};
    for (const note of this.doc.footnotes) {
      const id = this.footnoteIds.get(note.label);
      if (!id) continue;
      footnotes[String(id)] = {
        children: [new Paragraph({ children: await this.inline(note.content, this.contentPx) })]
      };
    }

    const size = pageSizeMm(o.page);
    const margins = pageMarginsMm(o.page);
    const landscape = o.page.orientation === 'landscape';
    const font = { ascii: o.font, hAnsi: o.font, cs: o.font, eastAsia: o.eastAsiaFont };
    const codeFont = { ascii: o.codeFont, hAnsi: o.codeFont, cs: o.codeFont, eastAsia: o.eastAsiaFont };
    const half = (pt: number) => Math.round(pt * 2);
    const study = this.study;
    const heading = (pt: number, color: string, before: number) => ({
      run: { font, size: half(pt), bold: true, color: study ? STUDY.ink : color },
      paragraph: { spacing: { before, after: 120 }, keepNext: true, keepLines: true }
    });

    const document = new Document({
      title: this.doc.meta.title ?? this.doc.title,
      creator: this.doc.meta.author ?? '',
      subject: this.doc.meta.subject,
      keywords: this.doc.meta.keywords,
      description: this.doc.meta.description,
      features: { updateFields: false },
      // Writes the table of contents' page numbers, so Word shows it without asking to update fields.
      ...(this.doc.blocks.some((b) => b.type === 'toc') ? { pageNumbers: estimatePageNumbers } : {}),
      footnotes,
      numbering: {
        config: [...this.numbering.entries()].map(([reference, levels]) => ({ reference, levels }))
      },
      styles: {
        default: {
          document: {
            run: { font, size: half(o.fontSize), language: { value: 'en-US', eastAsia: 'ko-KR' } },
            paragraph: { spacing: { after: 120, line: 288 } }
          },
          heading1: study
            ? {
                ...heading(o.fontSize + 7, '1F3864', 360),
                // A heavy rule above each chapter title
                paragraph: {
                  spacing: { before: 360, after: 160 },
                  keepNext: true,
                  keepLines: true,
                  border: { top: { style: BorderStyle.SINGLE, size: 18, color: STUDY.ink, space: 8 } }
                }
              }
            : heading(o.fontSize + 7, '1F3864', 360),
          heading2: heading(o.fontSize + 4, '2F5496', 280),
          heading3: heading(o.fontSize + 2, '2F5496', 240),
          heading4: heading(o.fontSize + 1, '2F5496', 200),
          heading5: heading(o.fontSize, '2F5496', 200),
          heading6: heading(o.fontSize, '595959', 200),
          listParagraph: { paragraph: { spacing: { after: 0 } } }
        },
        paragraphStyles: [
          {
            id: 'Quote',
            name: 'Quote',
            basedOn: 'Normal',
            next: 'Normal',
            quickFormat: true,
            run: { italics: true, color: '595959' },
            paragraph: {
              indent: { left: 360 },
              border: { left: { style: BorderStyle.SINGLE, size: 18, color: 'D0D7DE', space: 8 } }
            }
          },
          {
            id: 'Code',
            name: 'Code',
            basedOn: 'Normal',
            quickFormat: true,
            run: { font: codeFont, size: half(Math.max(6, o.fontSize - 1.5)), noProof: true },
            paragraph: {
              spacing: { before: 0, after: 0, line: 240 },
              shading: { type: ShadingType.CLEAR, fill: study ? STUDY.codeBg : 'F6F8FA', color: 'auto' },
              border: study
                ? {
                    top: { style: BorderStyle.SINGLE, size: 4, color: STUDY.codeBg, space: 4 },
                    bottom: { style: BorderStyle.SINGLE, size: 4, color: STUDY.codeBg, space: 4 },
                    left: { style: BorderStyle.SINGLE, size: 18, color: STUDY.rule, space: 8 },
                    right: { style: BorderStyle.SINGLE, size: 4, color: STUDY.codeBg, space: 4 }
                  }
                : {
                    top: { style: BorderStyle.SINGLE, size: 4, color: 'E1E4E8', space: 4 },
                    bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E1E4E8', space: 4 },
                    left: { style: BorderStyle.SINGLE, size: 4, color: 'E1E4E8', space: 4 },
                    right: { style: BorderStyle.SINGLE, size: 4, color: 'E1E4E8', space: 4 }
                  }
            }
          },
          {
            id: 'CodeTitle',
            name: 'Code Title',
            basedOn: 'Normal',
            next: 'Code',
            run: { font: codeFont, size: half(Math.max(6, o.fontSize - 2)), bold: true, color: '57606A' },
            paragraph: { spacing: { before: 120, after: 40 }, keepNext: true }
          },
          {
            id: 'TOCHeading',
            name: 'TOC Heading',
            basedOn: 'Normal',
            next: 'Normal',
            run: { font, size: half(o.fontSize + 5), bold: true, color: '1F3864' },
            paragraph: { spacing: { before: 240, after: 120 } }
          }
        ],
        characterStyles: [
          {
            id: 'CodeChar',
            name: 'Code Char',
            basedOn: 'DefaultParagraphFont',
            quickFormat: true,
            run: {
              font: codeFont,
              size: half(Math.max(6, o.fontSize - 1)),
              shading: { type: ShadingType.CLEAR, fill: study ? STUDY.inlineCode : 'EFF1F3', color: 'auto' },
              noProof: true
            }
          },
          {
            id: 'Hyperlink',
            name: 'Hyperlink',
            basedOn: 'DefaultParagraphFont',
            run: { color: '0563C1', underline: {} }
          }
        ]
      },
      sections: [
        {
          properties: {
            page: {
              size: {
                width: convertMillimetersToTwip(landscape ? size.height : size.width),
                height: convertMillimetersToTwip(landscape ? size.width : size.height),
                orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT
              },
              margin: {
                top: convertMillimetersToTwip(margins.top),
                right: convertMillimetersToTwip(margins.right),
                bottom: convertMillimetersToTwip(margins.bottom),
                left: convertMillimetersToTwip(margins.left),
                header: convertMillimetersToTwip(Math.min(12.7, margins.top / 2)),
                footer: convertMillimetersToTwip(Math.min(12.7, margins.bottom / 2))
              }
            }
          },
          footers: o.pageNumbers
            ? {
                default: new Footer({
                  children: [
                    study
                      ? // Study style: document title at the left, "n / N" at the right
                        new Paragraph({
                          tabStops: [
                            { type: TabStopType.RIGHT, position: convertMillimetersToTwip(contentWidthMm(o.page)) }
                          ],
                          children: [
                            new TextRun({
                              children: [
                                this.doc.meta.title ?? this.doc.title,
                                new Tab(),
                                PageNumber.CURRENT,
                                ' / ',
                                PageNumber.TOTAL_PAGES
                              ],
                              size: half(o.fontSize - 2.5),
                              color: '808080'
                            })
                          ]
                        })
                      : new Paragraph({
                          alignment: AlignmentType.CENTER,
                          children: [new TextRun({ children: [PageNumber.CURRENT], size: half(o.fontSize - 1.5) })]
                        })
                  ]
                })
              }
            : undefined,
          children: body.length ? body : [new Paragraph({ children: [] })]
        }
      ]
    });
    return Packer.toBuffer(document) as Promise<Uint8Array>;
  }
}

/** Builds a .docx file from the export model. */
export async function buildDocx(doc: ExportDoc, options: DocxExportOptions, assets: DocxAssets): Promise<Uint8Array> {
  return new DocxWriter(doc, options, assets).build();
}
