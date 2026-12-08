/**
 * @fileoverview Export options dialog (File → Export → HTML / PDF / Word): paper size, orientation,
 * margins, scale, header/footer, fonts … with a small page preview that shows the text column.
 * Returns the edited options, or null when cancelled. The caller saves them in the settings, so
 * "Export with Previous Settings" repeats them without asking.
 */
import {
  contentWidthMm,
  normalizeExportOptions,
  PAPER_MM,
  PAPER_SIZES,
  pageMarginsMm,
  pageSizeMm,
  type ExportOptions,
  type PageSetup
} from '../../shared/exportModel';
import { t } from '../../shared/i18n';

export type DialogFormat = 'pdf' | 'docx' | 'html';

type Values = Record<string, string | boolean>;

interface FieldDef {
  name: string;
  label: string;
  kind: 'select' | 'number' | 'text' | 'checkbox';
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  /** Suggestions for text inputs. */
  suggestions?: string[];
  /** Shown only while this returns true. */
  visible?: (v: Values) => boolean;
  /** Takes the full row width. */
  wide?: boolean;
}

const fmt = (n: number) => String(Math.round(n * 10) / 10);

function paperOptions() {
  return PAPER_SIZES.map((p) => ({
    value: p,
    label: p === 'custom' ? t('exportDialog.paperCustom') : `${p} (${fmt(PAPER_MM[p][0])} × ${fmt(PAPER_MM[p][1])} mm)`
  }));
}

function marginOptions() {
  return [
    { value: 'normal', label: t('exportDialog.marginNormal') },
    { value: 'narrow', label: t('exportDialog.marginNarrow') },
    { value: 'moderate', label: t('exportDialog.marginModerate') },
    { value: 'wide', label: t('exportDialog.marginWide') },
    { value: 'custom', label: t('exportDialog.marginCustom') }
  ];
}

const customPaper = (v: Values) => v.paper === 'custom';
const customMargins = (v: Values) => v.margins === 'custom';

function pageFields(): FieldDef[] {
  return [
    { name: 'paper', label: t('exportDialog.paper'), kind: 'select', options: paperOptions(), wide: true },
    { name: 'customWidthMm', label: t('exportDialog.width'), kind: 'number', min: 50, max: 1200, visible: customPaper },
    {
      name: 'customHeightMm',
      label: t('exportDialog.height'),
      kind: 'number',
      min: 50,
      max: 1200,
      visible: customPaper
    },
    {
      name: 'orientation',
      label: t('exportDialog.orientation'),
      kind: 'select',
      options: [
        { value: 'portrait', label: t('exportDialog.portrait') },
        { value: 'landscape', label: t('exportDialog.landscape') }
      ]
    },
    { name: 'margins', label: t('exportDialog.margins'), kind: 'select', options: marginOptions() },
    {
      name: 'mTop',
      label: t('exportDialog.marginTop'),
      kind: 'number',
      min: 0,
      max: 100,
      step: 0.5,
      visible: customMargins
    },
    {
      name: 'mBottom',
      label: t('exportDialog.marginBottom'),
      kind: 'number',
      min: 0,
      max: 100,
      step: 0.5,
      visible: customMargins
    },
    {
      name: 'mLeft',
      label: t('exportDialog.marginLeft'),
      kind: 'number',
      min: 0,
      max: 100,
      step: 0.5,
      visible: customMargins
    },
    {
      name: 'mRight',
      label: t('exportDialog.marginRight'),
      kind: 'number',
      min: 0,
      max: 100,
      step: 0.5,
      visible: customMargins
    }
  ];
}

const themeOptions = () => [
  { value: 'light', label: t('exportDialog.themeLight') },
  { value: 'current', label: t('exportDialog.themeCurrent') }
];

/** Document style choice, shared by the three formats ('current' = the document / app setting). */
const docStyleField = (visible?: (v: Values) => boolean): FieldDef => ({
  name: 'docStyle',
  label: t('exportDialog.docStyle'),
  kind: 'select',
  wide: true,
  options: [
    { value: 'current', label: t('exportDialog.docStyleCurrent') },
    { value: 'default', label: t('docStyle.default') },
    { value: 'study', label: t('docStyle.study') }
  ],
  ...(visible ? { visible } : {})
});

const LATIN_FONTS = ['Calibri', 'Arial', 'Segoe UI', 'Times New Roman', 'Cambria', 'Georgia', 'Aptos'];
const CJK_FONTS = ['맑은 고딕', '나눔고딕', '바탕', '굴림', '돋움', 'Noto Sans KR', 'Pretendard'];
const CODE_FONTS = ['Consolas', 'Cascadia Mono', 'D2Coding', 'Courier New', 'JetBrains Mono'];

function fieldsFor(format: DialogFormat): FieldDef[] {
  if (format === 'html') {
    return [
      { name: 'theme', label: t('exportDialog.theme'), kind: 'select', options: themeOptions(), wide: true },
      docStyleField(),
      { name: 'embedFonts', label: t('exportDialog.embedFonts'), kind: 'checkbox', wide: true }
    ];
  }
  if (format === 'pdf') {
    return [
      ...pageFields(),
      { name: 'scale', label: t('exportDialog.scale'), kind: 'number', min: 50, max: 200, step: 5 },
      {
        name: 'headerFooter',
        label: t('exportDialog.headerFooter'),
        kind: 'select',
        options: [
          { value: 'none', label: t('exportDialog.hfNone') },
          { value: 'pageNumber', label: t('exportDialog.hfPage') },
          { value: 'titleAndPage', label: t('exportDialog.hfTitlePage') }
        ]
      },
      { name: 'theme', label: t('exportDialog.theme'), kind: 'select', options: themeOptions(), wide: true },
      docStyleField(),
      { name: 'printBackground', label: t('exportDialog.printBackground'), kind: 'checkbox', wide: true },
      { name: 'h1PageBreak', label: t('exportDialog.h1PageBreak'), kind: 'checkbox', wide: true }
    ];
  }
  const builtin = (v: Values) => v.engine !== 'pandoc';
  return [
    {
      name: 'engine',
      label: t('exportDialog.engine'),
      kind: 'select',
      wide: true,
      options: [
        { value: 'builtin', label: t('exportDialog.engineBuiltin') },
        { value: 'pandoc', label: t('exportDialog.enginePandoc') }
      ]
    },
    ...pageFields().map((f) => ({ ...f, visible: f.visible ? (v: Values) => builtin(v) && f.visible!(v) : builtin })),
    { name: 'font', label: t('exportDialog.font'), kind: 'text', suggestions: LATIN_FONTS, visible: builtin },
    {
      name: 'eastAsiaFont',
      label: t('exportDialog.eastAsiaFont'),
      kind: 'text',
      suggestions: CJK_FONTS,
      visible: builtin
    },
    { name: 'codeFont', label: t('exportDialog.codeFont'), kind: 'text', suggestions: CODE_FONTS, visible: builtin },
    {
      name: 'fontSize',
      label: t('exportDialog.fontSize'),
      kind: 'number',
      min: 6,
      max: 36,
      step: 0.5,
      visible: builtin
    },
    docStyleField(builtin),
    { name: 'pageNumbers', label: t('exportDialog.pageNumbers'), kind: 'checkbox', wide: true, visible: builtin }
  ];
}

function pageValues(page: PageSetup): Values {
  const m = page.customMarginsMm;
  return {
    paper: page.paper,
    customWidthMm: String(page.customWidthMm),
    customHeightMm: String(page.customHeightMm),
    orientation: page.orientation,
    margins: page.margins,
    mTop: String(m.top),
    mBottom: String(m.bottom),
    mLeft: String(m.left),
    mRight: String(m.right)
  };
}

function initialValues(format: DialogFormat, o: ExportOptions): Values {
  if (format === 'html') return { theme: o.html.theme, embedFonts: o.html.embedFonts, docStyle: o.html.docStyle };
  if (format === 'pdf') {
    const p = o.pdf;
    return {
      ...pageValues(p.page),
      scale: String(p.scale),
      headerFooter: p.headerFooter,
      theme: p.theme,
      printBackground: p.printBackground,
      h1PageBreak: p.h1PageBreak,
      docStyle: p.docStyle
    };
  }
  const d = o.docx;
  return {
    ...pageValues(d.page),
    engine: d.engine,
    font: d.font,
    eastAsiaFont: d.eastAsiaFont,
    codeFont: d.codeFont,
    fontSize: String(d.fontSize),
    pageNumbers: d.pageNumbers,
    docStyle: d.docStyle
  };
}

function pageFrom(v: Values): unknown {
  return {
    paper: v.paper,
    customWidthMm: v.customWidthMm,
    customHeightMm: v.customHeightMm,
    orientation: v.orientation,
    margins: v.margins,
    customMarginsMm: { top: v.mTop, bottom: v.mBottom, left: v.mLeft, right: v.mRight }
  };
}

/** Applies the dialog values for `format` onto `base` (validated). */
export function applyDialogValues(format: DialogFormat, base: ExportOptions, v: Values): ExportOptions {
  const next: Record<string, unknown> = { ...base };
  if (format === 'html') next.html = { theme: v.theme, embedFonts: v.embedFonts, docStyle: v.docStyle };
  else if (format === 'pdf')
    next.pdf = {
      page: pageFrom(v),
      scale: v.scale,
      headerFooter: v.headerFooter,
      theme: v.theme,
      printBackground: v.printBackground,
      h1PageBreak: v.h1PageBreak,
      docStyle: v.docStyle
    };
  else
    next.docx = {
      page: pageFrom(v),
      engine: v.engine,
      font: v.font,
      eastAsiaFont: v.eastAsiaFont,
      codeFont: v.codeFont,
      fontSize: v.fontSize,
      pageNumbers: v.pageNumbers,
      docStyle: v.docStyle
    };
  return normalizeExportOptions(next);
}

function titleOf(format: DialogFormat): string {
  return format === 'pdf'
    ? t('exportDialog.titlePdf')
    : format === 'docx'
      ? t('exportDialog.titleDocx')
      : t('exportDialog.titleHtml');
}

let listSeq = 0;

export function showExportDialog(format: DialogFormat, current: ExportOptions): Promise<ExportOptions | null> {
  return new Promise((resolve) => {
    const fields = fieldsFor(format);
    const values = initialValues(format, current);

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop prompt-backdrop';
    const box = document.createElement('div');
    box.className = 'prompt-dialog export-dialog';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');

    const title = document.createElement('div');
    title.className = 'prompt-title';
    title.textContent = titleOf(format);
    box.appendChild(title);

    const body = document.createElement('div');
    body.className = 'export-dialog-body';
    const grid = document.createElement('div');
    grid.className = 'export-dialog-grid';
    body.appendChild(grid);

    const hasPage = format !== 'html';
    const preview = document.createElement('div');
    preview.className = 'export-page-preview';
    const sheet = document.createElement('div');
    sheet.className = 'export-page-sheet';
    const textArea = document.createElement('div');
    textArea.className = 'export-page-text';
    sheet.appendChild(textArea);
    const caption = document.createElement('div');
    caption.className = 'export-page-caption';
    preview.append(sheet, caption);
    if (hasPage) body.appendChild(preview);
    box.appendChild(body);

    const rows = new Map<string, HTMLElement>();
    const read = (): Values => {
      const out: Values = { ...values };
      for (const f of fields) {
        const input = rows.get(f.name)?.querySelector<HTMLInputElement | HTMLSelectElement>('input,select');
        if (!input) continue;
        out[f.name] = f.kind === 'checkbox' ? (input as HTMLInputElement).checked : input.value;
      }
      return out;
    };

    const refresh = () => {
      const v = read();
      for (const f of fields) {
        const row = rows.get(f.name);
        if (row) row.hidden = f.visible ? !f.visible(v) : false;
      }
      if (!hasPage) return;
      const opts = applyDialogValues(format, current, v);
      const page = format === 'pdf' ? opts.pdf.page : opts.docx.page;
      const size = pageSizeMm(page);
      const m = pageMarginsMm(page);
      const scale = 110 / Math.max(size.width, size.height);
      sheet.style.width = `${size.width * scale}px`;
      sheet.style.height = `${size.height * scale}px`;
      textArea.style.left = `${m.left * scale}px`;
      textArea.style.right = `${m.right * scale}px`;
      textArea.style.top = `${m.top * scale}px`;
      textArea.style.bottom = `${m.bottom * scale}px`;
      caption.textContent = t('exportDialog.textWidth', {
        width: fmt(contentWidthMm(page)),
        paper: `${fmt(size.width)} × ${fmt(size.height)} mm`
      });
    };

    for (const f of fields) {
      const row = document.createElement('label');
      row.className = `prompt-field export-field${f.kind === 'checkbox' ? ' export-field-check' : ''}${f.wide ? ' is-wide' : ''}`;
      const span = document.createElement('span');
      span.textContent = f.label;
      let input: HTMLInputElement | HTMLSelectElement;
      if (f.kind === 'select') {
        const select = document.createElement('select');
        for (const o of f.options ?? []) {
          const opt = document.createElement('option');
          opt.value = o.value;
          opt.textContent = o.label;
          select.appendChild(opt);
        }
        select.value = String(values[f.name] ?? '');
        input = select;
      } else {
        const el = document.createElement('input');
        el.name = f.name;
        if (f.kind === 'checkbox') {
          el.type = 'checkbox';
          el.checked = Boolean(values[f.name]);
        } else {
          el.type = f.kind === 'number' ? 'number' : 'text';
          el.value = String(values[f.name] ?? '');
          el.spellcheck = false;
          if (f.min !== undefined) el.min = String(f.min);
          if (f.max !== undefined) el.max = String(f.max);
          if (f.step !== undefined) el.step = String(f.step);
          if (f.suggestions) {
            const list = document.createElement('datalist');
            list.id = `export-dialog-list-${++listSeq}`;
            for (const s of f.suggestions) {
              const opt = document.createElement('option');
              opt.value = s;
              list.appendChild(opt);
            }
            el.setAttribute('list', list.id);
            row.appendChild(list);
          }
        }
        input = el;
      }
      input.addEventListener('input', refresh);
      input.addEventListener('change', refresh);
      if (f.kind === 'checkbox') row.append(input, span);
      else row.append(span, input);
      grid.appendChild(row);
      rows.set(f.name, row);
    }

    const hint = document.createElement('div');
    hint.className = 'prompt-message export-dialog-hint';
    hint.textContent = t('exportDialog.hint');
    box.appendChild(hint);

    const actions = document.createElement('div');
    actions.className = 'prompt-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'toolbar-btn';
    cancelBtn.textContent = t('common.cancel');
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'toolbar-btn settings-primary-btn';
    okBtn.textContent = t('exportDialog.export');
    actions.append(cancelBtn, okBtn);
    box.appendChild(actions);

    backdrop.appendChild(box);
    document.body.appendChild(backdrop);
    refresh();

    const finish = (result: ExportOptions | null) => {
      backdrop.remove();
      resolve(result);
    };
    okBtn.addEventListener('click', () => finish(applyDialogValues(format, current, read())));
    cancelBtn.addEventListener('click', () => finish(null));
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) finish(null);
    });
    box.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(null);
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLSelectElement)) {
        e.preventDefault();
        e.stopPropagation();
        okBtn.click();
      }
    });
    okBtn.focus();
  });
}
