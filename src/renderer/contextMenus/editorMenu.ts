/**
 * @fileoverview Context-menu definitions for the WYSIWYG editor and the source-code editor.
 * Pure functions: (context) → menu entries, so they can be unit-tested without Electron.
 * Layout: situational group (spelling / link / image) → edit icon row → Copy/Paste As ▸ →
 * code tools → format grid → indent row → Table ▸ / Paragraph ▸ / Insert ▸ → delete block → web search.
 */

import { t, type MessageKey } from '../../shared/i18n';
import type { ContextMenuPayload } from '../../preload/index';
import type { EditorContextInfo } from '../editor/createEditor';
import { icons, item, sep, submenu, type MenuEntry } from '../ui/menu';

export interface EditorMenuActions {
  native: (cmd: 'cut' | 'copy' | 'paste' | 'delete' | 'selectAll') => void;
  format: (cmd: string) => void;
  action: (name: string, arg?: unknown) => void;
  replaceMisspelling: (word: string) => void;
  addWord: (word: string) => void;
  openLink: (href: string) => void;
  copyText: (text: string) => void;
  copyImage: () => void;
  revealImage: (src: string) => void;
  setImageZoom: (pos: number, zoom: string | null) => void;
  setImageSyntax: (pos: number, useHtml: boolean) => void;
  /** 'center' resets to the default (no align attribute). */
  setImageAlign: (pos: number, align: 'left' | 'center' | 'right') => void;
  deleteImage: (pos: number) => void;
  deleteBlock: (pos: number) => void;
  setColumnAlign: (align: 'left' | 'center' | 'right' | null) => void;
  insertImage: () => void;
  searchWeb: (text: string) => void;
  uploadImage: (pos: number, src: string) => void;
  copyImageToFolder: (pos: number, src: string) => void;
  moveImage: (pos: number, src: string) => void;
  saveImageAs: (src: string) => void;
  /** Copies the clicked diagram / math as a PNG image. */
  copyGraphic: () => void;
  /** Saves the clicked diagram / math as PNG or SVG. */
  saveGraphic: () => void;
}

/** Parts of the app UI that can be shown / hidden. */
export type ChromePart = 'toolbar' | 'tabBar' | 'statusBar' | 'sidebar';

/** Current visibility of the app UI (`clean` = everything hidden by Clean View). */
export interface ViewState {
  clean: boolean;
  toolbar: boolean;
  tabBar: boolean;
  statusBar: boolean;
  sidebar: boolean;
}

export interface ViewMenuActions {
  toggleClean: () => void;
  setPart: (part: ChromePart, visible: boolean) => void;
}

/**
 * Show / hide UI: "Clean View" hides everything at once (toolbar, tab bar, status bar, sidebar and
 * the window menu bar); the parts can also be toggled one by one.
 */
export function buildViewMenu(
  state: ViewState,
  actions: ViewMenuActions,
  shortcut: (label: string) => string | undefined = () => undefined
): MenuEntry[] {
  const part = (key: ChromePart, label: MessageKey, menuLabel?: string) =>
    item(t(label), () => actions.setPart(key, !state[key]), {
      checked: state[key],
      shortcut: menuLabel ? shortcut(menuLabel) : undefined
    });
  return [
    item(t(state.clean ? 'ctx.view.exitClean' : 'ctx.view.clean'), () => actions.toggleClean(), {
      checked: state.clean,
      shortcut: shortcut('깔끔하게 보기')
    }),
    sep(),
    part('toolbar', 'ctx.view.toolbar'),
    part('tabBar', 'ctx.view.tabBar'),
    part('statusBar', 'ctx.view.statusBar'),
    part('sidebar', 'ctx.view.sidebar', '사이드바')
  ];
}

export interface EditorMenuContext {
  info: EditorContextInfo;
  /** Show / hide UI submenu at the end of the menu. */
  view?: { state: ViewState; actions: ViewMenuActions };
  payload: Pick<ContextMenuPayload, 'selectionText' | 'misspelledWord' | 'dictionarySuggestions' | 'linkURL'>;
  actions: EditorMenuActions;
  /** Rendered diagram / math under the pointer (enables copy as image / save as). */
  graphic?: 'diagram' | 'math' | null;
  /** Current accelerator for a menu label (user overrides included), for display. */
  shortcut: (label: string) => string | undefined;
}

export const IMAGE_ZOOM_STEPS = ['25%', '33%', '50%', '67%', '80%', '100%', '150%', '200%'];

const isWebUrl = (href: string) => /^(https?:|mailto:)/i.test(href);
const truncate = (text: string, n: number) => (text.length > n ? `${text.slice(0, n)}…` : text);

/** Image path as written in Markdown (the app serves local files via `mdlocal://…?path=`). */
export function displayImagePath(src: string): string {
  const m = /[?&]path=([^&]+)/.exec(src);
  return m ? decodeURIComponent(m[1]) : src;
}

function spellingGroup(ctx: EditorMenuContext): MenuEntry[] {
  const { misspelledWord, dictionarySuggestions } = ctx.payload;
  if (!misspelledWord) return [];
  const out: MenuEntry[] = dictionarySuggestions.length
    ? dictionarySuggestions.slice(0, 6).map((w) => item(w, () => ctx.actions.replaceMisspelling(w)))
    : [item(t('ctx.spell.noSuggestions'), () => undefined, { disabled: true })];
  out.push(
    item(t('ctx.spell.addToDictionary', { word: truncate(misspelledWord, 20) }), () =>
      ctx.actions.addWord(misspelledWord)
    ),
    sep()
  );
  return out;
}

function linkGroup(ctx: EditorMenuContext): MenuEntry[] {
  const href = ctx.info.linkHref || ctx.payload.linkURL;
  if (!href || ctx.info.image) return [];
  return [
    item(t('ctx.link.open'), () => ctx.actions.openLink(href), {
      shortcut: t('ctx.link.ctrlClick'),
      disabled: !isWebUrl(href) && !href.startsWith('#')
    }),
    item(t('ctx.link.copyAddress'), () => ctx.actions.copyText(href)),
    sep()
  ];
}

function imageGroup(ctx: EditorMenuContext): MenuEntry[] {
  const img = ctx.info.image;
  if (!img) return [];
  const { actions } = ctx;
  const ro = ctx.info.readOnly;
  const currentZoom = img.zoom ?? '100%';
  return [
    item(t('ctx.image.reveal'), () => actions.revealImage(img.src), { disabled: isWebUrl(img.src) }),
    item(t('ctx.image.copy'), () => actions.copyImage()),
    item(t('ctx.image.copyPath'), () => actions.copyText(displayImagePath(img.src))),
    item(t('ctx.image.saveAs'), () => actions.saveImageAs(img.src)),
    sep(),
    item(t('ctx.image.copyToFolder'), () => actions.copyImageToFolder(img.pos, img.src), {
      disabled: ro || isWebUrl(img.src)
    }),
    item(t('ctx.image.move'), () => actions.moveImage(img.pos, img.src), { disabled: ro || isWebUrl(img.src) }),
    item(t('ctx.image.upload'), () => actions.uploadImage(img.pos, img.src), { disabled: ro || isWebUrl(img.src) }),
    sep(),
    submenu(
      t('ctx.image.align'),
      (['left', 'center', 'right'] as const).map((a) =>
        item(
          t(a === 'left' ? 'ctx.image.alignLeft' : a === 'center' ? 'ctx.image.alignCenter' : 'ctx.image.alignRight'),
          () => actions.setImageAlign(img.pos, a),
          { checked: (img.align === 'left' || img.align === 'right' ? img.align : 'center') === a }
        )
      ),
      { disabled: ro }
    ),
    submenu(
      t('ctx.image.zoom'),
      IMAGE_ZOOM_STEPS.map((z) =>
        item(z, () => actions.setImageZoom(img.pos, z === '100%' ? null : z), { checked: currentZoom === z })
      ),
      { disabled: ro }
    ),
    submenu(
      t('ctx.image.syntax'),
      [
        item('Markdown  ![](…)', () => actions.setImageSyntax(img.pos, false), { checked: !img.useHtml }),
        item('HTML  <img>', () => actions.setImageSyntax(img.pos, true), { checked: img.useHtml })
      ],
      { disabled: ro }
    ),
    item(t('ctx.image.delete'), () => actions.deleteImage(img.pos), { disabled: ro, danger: true }),
    sep()
  ];
}

function graphicGroup(ctx: EditorMenuContext): MenuEntry[] {
  if (!ctx.graphic) return [];
  const diagram = ctx.graphic === 'diagram';
  return [
    item(t(diagram ? 'ctx.graphic.copyDiagram' : 'ctx.graphic.copyMath'), () => ctx.actions.copyGraphic()),
    item(t(diagram ? 'ctx.graphic.saveDiagram' : 'ctx.graphic.saveMath'), () => ctx.actions.saveGraphic()),
    sep()
  ];
}

function copyPasteAsMenu(ctx: EditorMenuContext): MenuEntry {
  const { info, actions, shortcut } = ctx;
  const entries: MenuEntry[] = [
    item(t('ctx.copyAs.markdown'), () => actions.action('copyAsMarkdown'), { shortcut: shortcut('마크다운으로 복사') }),
    item(t('ctx.copyAs.html'), () => actions.action('copyAsHtml')),
    item(t('ctx.copyAs.noTheme'), () => actions.action('copyNoTheme')),
    item(t('ctx.copyAs.plain'), () => actions.action('copyAsPlain')),
    item(t('ctx.copyAs.word'), () => actions.action('copyToWord'))
  ];
  if (info.inMath) {
    entries.push(
      sep(),
      item(t('ctx.copyAs.mathml'), () => actions.action('copyMathML')),
      item(t('ctx.copyAs.tex'), () => actions.action('copyTeX'))
    );
  }
  if (ctx.graphic) {
    entries.push(
      sep(),
      item(t('ctx.copyAs.image'), () => actions.copyGraphic())
    );
  }
  entries.push(
    sep(),
    item(t('ctx.pastePlain'), () => actions.action('pastePlain'), {
      shortcut: shortcut('일반 텍스트로 붙여넣기'),
      disabled: info.readOnly
    })
  );
  return submenu(t('ctx.copyAs.menu'), entries);
}

function tableMenu(ctx: EditorMenuContext): MenuEntry[] {
  if (!ctx.info.inTable) return [];
  const f = ctx.actions.format;
  const ro = ctx.info.readOnly;
  return [
    submenu(
      t('ctx.table.menu'),
      [
        item(t('ctx.table.insertRowAbove'), () => f('table:addRowBefore')),
        item(t('ctx.table.insertRowBelow'), () => f('table:addRowAfter'), { shortcut: ctx.shortcut('아래에 행 추가') }),
        item(t('ctx.table.insertColLeft'), () => f('table:addColBefore')),
        item(t('ctx.table.insertColRight'), () => f('table:addColAfter')),
        sep(),
        item(t('ctx.table.moveRowUp'), () => f('table:moveRowUp'), { shortcut: 'Alt+↑' }),
        item(t('ctx.table.moveRowDown'), () => f('table:moveRowDown'), { shortcut: 'Alt+↓' }),
        item(t('ctx.table.moveColLeft'), () => f('table:moveColLeft'), { shortcut: 'Alt+←' }),
        item(t('ctx.table.moveColRight'), () => f('table:moveColRight'), { shortcut: 'Alt+→' }),
        sep(),
        item(t('ctx.table.alignLeft'), () => ctx.actions.setColumnAlign('left')),
        item(t('ctx.table.alignCenter'), () => ctx.actions.setColumnAlign('center')),
        item(t('ctx.table.alignRight'), () => ctx.actions.setColumnAlign('right')),
        sep(),
        item(t('ctx.table.deleteRow'), () => f('table:deleteRow'), { shortcut: ctx.shortcut('행 삭제') }),
        item(t('ctx.table.deleteCol'), () => f('table:deleteCol')),
        sep(),
        item(t('ctx.table.prettySource'), () => f('table:togglePretty'), { checked: ctx.info.tablePretty }),
        item(t('ctx.table.copyMarkdown'), () => ctx.actions.action('copyTable')),
        item(t('ctx.table.delete'), () => f('table:deleteTable'), { danger: true })
      ],
      { disabled: ro }
    )
  ];
}

function paragraphMenu(ctx: EditorMenuContext): MenuEntry {
  const { info, actions, shortcut } = ctx;
  const levels = [1, 2, 3, 4, 5, 6].map((n) =>
    item(t('ctx.para.heading', { n }), () => actions.format(`heading:${n}`), {
      shortcut: shortcut(`제목 ${n}`),
      checked: info.blockType === 'heading' && info.headingLevel === n
    })
  );
  return submenu(
    t('ctx.para.menu'),
    [
      ...levels,
      sep(),
      item(t('ctx.para.paragraph'), () => actions.format('paragraph'), {
        shortcut: shortcut('본문'),
        checked: info.blockType === 'paragraph'
      }),
      sep(),
      item(t('ctx.para.increaseHeading'), () => actions.format('heading:increase'), {
        shortcut: shortcut('제목 수준 올리기')
      }),
      item(t('ctx.para.decreaseHeading'), () => actions.format('heading:decrease'), {
        shortcut: shortcut('제목 수준 낮추기')
      })
    ],
    { disabled: info.readOnly || info.inCodeBlock || info.inTable }
  );
}

function insertMenu(ctx: EditorMenuContext): MenuEntry {
  const { actions, shortcut, info } = ctx;
  const f = actions.format;
  return submenu(
    t('ctx.insert.menu'),
    [
      item(t('ctx.insert.image'), () => actions.insertImage(), { shortcut: shortcut('로컬 이미지 삽입...') }),
      sep(),
      item(t('ctx.insert.table'), () => f('table'), { shortcut: shortcut('표 삽입') }),
      item(t('ctx.insert.codeFence'), () => f('code_block'), { shortcut: shortcut('코드 펜스') }),
      item(t('ctx.insert.mathBlock'), () => f('math_block'), { shortcut: shortcut('수식 블록') }),
      submenu(t('ctx.insert.diagram'), [
        item('mermaid', () => f('diagram:mermaid')),
        item(t('ctx.insert.diagramSequence'), () => f('diagram:sequence')),
        item(t('ctx.insert.diagramFlow'), () => f('diagram:flow'))
      ]),
      submenu(t('ctx.insert.callout'), [
        item(t('ctx.insert.calloutNote'), () => f('callout:NOTE')),
        item(t('ctx.insert.calloutTip'), () => f('callout:TIP')),
        item(t('ctx.insert.calloutImportant'), () => f('callout:IMPORTANT')),
        item(t('ctx.insert.calloutWarning'), () => f('callout:WARNING')),
        item(t('ctx.insert.calloutCaution'), () => f('callout:CAUTION')),
        item(t('ctx.insert.calloutSummary'), () => f('callout:SUMMARY')),
        item(t('ctx.insert.calloutMemo'), () => f('callout:MEMO')),
        item(t('ctx.insert.calloutCheck'), () => f('callout:CHECK')),
        item(t('ctx.insert.calloutQuestion'), () => f('callout:QUESTION'))
      ]),
      sep(),
      item(t('ctx.insert.footnote'), () => actions.action('insertFootnote')),
      item(t('ctx.insert.hr'), () => f('horizontal_rule')),
      item(t('ctx.insert.toc'), () => f('toc')),
      item(t('ctx.insert.frontMatter'), () => f('front_matter')),
      sep(),
      item(t('ctx.insert.paragraphAbove'), () => actions.action('insertParagraph', 'before')),
      item(t('ctx.insert.paragraphBelow'), () => actions.action('insertParagraph', 'after'))
    ],
    { disabled: info.readOnly }
  );
}

/** Builds the WYSIWYG editor context menu. */
export function buildEditorMenu(ctx: EditorMenuContext): MenuEntry[] {
  const { info, actions, shortcut } = ctx;
  const sel = info.hasSelection;
  const ro = info.readOnly;
  const has = (mark: string) => info.marks.includes(mark);
  const entries: MenuEntry[] = [...spellingGroup(ctx), ...linkGroup(ctx), ...imageGroup(ctx), ...graphicGroup(ctx)];

  entries.push(
    icons([
      { icon: 'cut', label: t('ctx.cut'), shortcut: 'Ctrl+X', disabled: !sel || ro, run: () => actions.native('cut') },
      { icon: 'copy', label: t('ctx.copy'), shortcut: 'Ctrl+C', disabled: !sel, run: () => actions.native('copy') },
      { icon: 'paste', label: t('ctx.paste'), shortcut: 'Ctrl+V', disabled: ro, run: () => actions.native('paste') },
      { icon: 'trash', label: t('ctx.deleteSelection'), disabled: !sel || ro, run: () => actions.native('delete') }
    ]),
    copyPasteAsMenu(ctx)
  );

  if (info.inCodeBlock) {
    entries.push(
      sep(),
      item(t('ctx.code.copyContent'), () => actions.action('copyCodeContent'), {
        shortcut: shortcut('코드 내용 복사')
      }),
      item(t('ctx.code.indentSelection'), () => actions.action('codeIndent', 'selection'), { disabled: ro }),
      item(t('ctx.code.indentAll'), () => actions.action('codeIndent', 'all'), { disabled: ro })
    );
  }

  if (!ro) {
    const inline = info.inCodeBlock
      ? []
      : [
          {
            icon: 'bold' as const,
            label: t('ctx.fmt.bold'),
            shortcut: shortcut('굵게'),
            active: has('strong'),
            run: () => actions.format('strong')
          },
          {
            icon: 'italic' as const,
            label: t('ctx.fmt.italic'),
            shortcut: shortcut('기울임'),
            active: has('em'),
            run: () => actions.format('em')
          },
          {
            icon: 'code' as const,
            label: t('ctx.fmt.inlineCode'),
            shortcut: shortcut('코드'),
            active: has('code'),
            run: () => actions.format('code')
          },
          {
            icon: 'link' as const,
            label: t('ctx.fmt.hyperlink'),
            shortcut: shortcut('하이퍼링크'),
            active: has('link'),
            run: () => actions.format('link')
          }
        ];
    const blocks =
      info.inCodeBlock || info.inTable
        ? []
        : [
            {
              icon: 'quote' as const,
              label: t('ctx.fmt.blockquote'),
              shortcut: shortcut('인용'),
              active: info.inQuote,
              run: () => actions.format('blockquote')
            },
            {
              icon: 'orderedList' as const,
              label: t('ctx.fmt.orderedList'),
              shortcut: shortcut('순서 있는 목록'),
              active: info.listType === 'ordered_list',
              run: () => actions.format('ordered_list')
            },
            {
              icon: 'bulletList' as const,
              label: t('ctx.fmt.bulletList'),
              shortcut: shortcut('순서 없는 목록'),
              active: info.listType === 'bullet_list',
              run: () => actions.format('bullet_list')
            },
            {
              icon: 'taskList' as const,
              label: t('ctx.fmt.taskList'),
              shortcut: shortcut('작업 목록'),
              active: info.listType === 'task_list',
              run: () => actions.format('task_list')
            }
          ];
    entries.push(sep(), icons([...inline, ...blocks], 4));
    if (info.inList) {
      entries.push(
        icons([
          {
            icon: 'outdent',
            label: t('ctx.outdent'),
            shortcut: shortcut('내어쓰기') ?? 'Shift+Tab',
            run: () => actions.action('listIndent', -1)
          },
          {
            icon: 'indent',
            label: t('ctx.indent'),
            shortcut: shortcut('들여쓰기') ?? 'Tab',
            run: () => actions.action('listIndent', 1)
          }
        ])
      );
    }
    if (info.listType === 'task_list') {
      entries.push(item(t('ctx.toggleTask'), () => actions.action('task', 'toggle')));
    }
  }

  entries.push(sep(), ...tableMenu(ctx), paragraphMenu(ctx), insertMenu(ctx));

  if (!ro) {
    entries.push(
      sep(),
      item(t('ctx.editBlockSource'), () => actions.action('editBlockSource'), {
        shortcut: shortcut('블록 원문 편집')
      })
    );
    if (info.marks.length > 0 || info.blockType === 'heading') {
      entries.push(
        item(t('ctx.editMarkSource'), () => actions.action('editMarkSource'), {
          shortcut: shortcut('서식 원문 편집')
        })
      );
    }
  }

  if (info.outerBlock && !ro) {
    const block = info.outerBlock;
    entries.push(
      sep(),
      item(t('ctx.deleteBlock', { block: block.label }), () => actions.deleteBlock(block.pos), { danger: true })
    );
  }

  const selected = ctx.payload.selectionText.trim();
  if (selected) {
    entries.push(
      sep(),
      item(t('ctx.searchWeb', { text: truncate(selected, 18) }), () => actions.searchWeb(selected))
    );
  }
  if (ctx.view) {
    entries.push(sep(), submenu(t('ctx.view.menu'), buildViewMenu(ctx.view.state, ctx.view.actions, ctx.shortcut)));
  }
  return entries;
}

export interface SourceMenuContext {
  hasSelection: boolean;
  readOnly: boolean;
  /** Plain `<input>` / `<textarea>` (find bar, dialogs): omits Paste as Plain Text and Exit Source Mode. */
  plainInput?: boolean;
  payload: Pick<ContextMenuPayload, 'selectionText' | 'misspelledWord' | 'dictionarySuggestions'>;
  actions: Pick<EditorMenuActions, 'native' | 'action' | 'replaceMisspelling' | 'addWord' | 'searchWeb'> & {
    exitSource: () => void;
  };
  shortcut: (label: string) => string | undefined;
}

/** Builds the (smaller) source-code mode context menu. */
export function buildSourceMenu(ctx: SourceMenuContext): MenuEntry[] {
  const { actions } = ctx;
  const entries: MenuEntry[] = [];
  const { misspelledWord, dictionarySuggestions } = ctx.payload;
  if (misspelledWord) {
    entries.push(
      ...(dictionarySuggestions.length
        ? dictionarySuggestions.slice(0, 6).map((w) => item(w, () => actions.replaceMisspelling(w)))
        : [item(t('ctx.spell.noSuggestions'), () => undefined, { disabled: true })]),
      item(t('ctx.spell.addToDictionary', { word: truncate(misspelledWord, 20) }), () =>
        actions.addWord(misspelledWord)
      ),
      sep()
    );
  }
  entries.push(
    icons([
      {
        icon: 'cut',
        label: t('ctx.cut'),
        shortcut: 'Ctrl+X',
        disabled: !ctx.hasSelection || ctx.readOnly,
        run: () => actions.native('cut')
      },
      {
        icon: 'copy',
        label: t('ctx.copy'),
        shortcut: 'Ctrl+C',
        disabled: !ctx.hasSelection,
        run: () => actions.native('copy')
      },
      {
        icon: 'paste',
        label: t('ctx.paste'),
        shortcut: 'Ctrl+V',
        disabled: ctx.readOnly,
        run: () => actions.native('paste')
      },
      {
        icon: 'trash',
        label: t('ctx.deleteSelection'),
        disabled: !ctx.hasSelection || ctx.readOnly,
        run: () => actions.native('delete')
      }
    ]),
    ...(ctx.plainInput
      ? []
      : [
          item(t('ctx.pastePlain'), () => actions.action('pastePlain'), {
            shortcut: ctx.shortcut('일반 텍스트로 붙여넣기'),
            disabled: ctx.readOnly
          })
        ]),
    item(t('ctx.selectAll'), () => actions.native('selectAll'), { shortcut: 'Ctrl+A' })
  );
  if (!ctx.plainInput)
    entries.push(
      sep(),
      item(t('ctx.exitSource'), () => actions.exitSource(), { shortcut: 'Ctrl+/' })
    );
  const selected = ctx.payload.selectionText.trim();
  if (selected)
    entries.push(
      sep(),
      item(t('ctx.searchWeb', { text: truncate(selected, 18) }), () => actions.searchWeb(selected))
    );
  return entries;
}
