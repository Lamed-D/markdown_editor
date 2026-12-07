/**
 * @fileoverview Fenced code block NodeView integrating CodeMirror 6 with our
 * self-implemented editor core (minimal diff sync, language selector,
 * arrow-key boundary escape, and IME isolation).
 */

import { t } from '../../../shared/i18n';
import { indentSelection, indentWithTab } from '@codemirror/commands';
import { appDefaultKeymap } from '../cmKeymaps';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { Compartment, EditorState as CMState, type Extension, RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView as CMView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap as cmKeymap,
  lineNumbers,
  ViewPlugin,
  type ViewUpdate
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { DocNode as PMNode, EditorView, exitCode, NodeView, Selection, TextSelection } from '../../../core/editor';
import { isDarkThemeActive, isDiagramLanguage, renderDiagramToSvg } from '../diagrams/diagramRenderer';
import { resolveCodeLanguage } from '../codeLanguage';
import {
  type CodeLineNumberMode,
  joinInfoString,
  parseCodeMeta,
  shouldShowLineNumbers,
  splitInfoString
} from '../codeBlockMeta';

/** Dispatched on `window` by the app whenever the theme changes so diagrams re-render. */
export const THEME_CHANGED_EVENT = 'md-editor-theme-changed';

let diagramsEnabled = true;
let lineNumberMode: CodeLineNumberMode = 'code';

/** Mounted code blocks, so a settings change can re-apply line numbers without a re-render. */
const liveCodeBlocks = new Set<CodeBlockView>();

/** The global line-number mode (설정 → 코드 블록 줄 번호), also followed by export. */
export function getCodeLineNumberMode(): CodeLineNumberMode {
  return lineNumberMode;
}

/** Sets the global line-number mode (설정 → 코드 블록 줄 번호) and refreshes open code blocks. */
export function setCodeLineNumberMode(mode: CodeLineNumberMode): void {
  if (mode === lineNumberMode) return;
  lineNumberMode = mode;
  for (const block of liveCodeBlocks) block.refreshDisplayOptions();
}

const highlightedLineDeco = Decoration.line({ class: 'cm-hl-line' });

/** Line background for the `{2,4-6}` lines of the info string (1-based, block-relative). */
function highlightedLines(lines: ReadonlySet<number>): Extension {
  if (lines.size === 0) return [];
  const build = (view: CMView): DecorationSet => {
    // Code blocks are small, so walk the highlighted numbers instead of the viewport.
    const builder = new RangeSetBuilder<Decoration>();
    const { doc } = view.state;
    const sorted = [...lines].filter((n) => n <= doc.lines).sort((a, b) => a - b);
    for (const n of sorted) {
      const line = doc.line(n);
      builder.add(line.from, line.from, highlightedLineDeco);
    }
    return builder.finish();
  };
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: CMView) {
        this.decorations = build(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged) this.decorations = build(update.view);
      }
    },
    { decorations: (v) => v.decorations }
  );
}

/** CodeMirror instance of the code block that most recently had focus (for 코드 도구 actions). */
let lastFocusedCode: CMView | null = null;

/**
 * Re-indents code in the active code block using its language's indentation rules
 * (코드 도구 → 선택 영역 / 전체 코드 자동 들여쓰기). Returns false when no code block is active
 * or the language provides no indentation service.
 */
export function autoIndentActiveCodeBlock(whole: boolean): boolean {
  const cm = lastFocusedCode;
  if (!cm || !cm.dom.isConnected) return false;
  if (whole) {
    const { anchor, head } = cm.state.selection.main;
    cm.dispatch({ selection: { anchor: 0, head: cm.state.doc.length } });
    indentSelection(cm);
    const len = cm.state.doc.length;
    cm.dispatch({ selection: { anchor: Math.min(anchor, len), head: Math.min(head, len) } });
  } else {
    indentSelection(cm);
  }
  cm.focus();
  return true;
}

/** Whether diagram code blocks render as pictures (also followed by export). */
export function areDiagramsRendered(): boolean {
  return diagramsEnabled;
}

export function setDiagramsRenderEnabled(enabled: boolean): void {
  diagramsEnabled = enabled;
}

/**
 * Classic CodeMirror palette. Colours are CSS variables so
 * dark themes can override them (see `--cm-*` in editor.css). Shared with the math block editor.
 */
export const lightHighlight = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.operatorKeyword],
    color: 'var(--cm-keyword, #770088)'
  },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--cm-comment, #aa5500)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--cm-string, #aa1111)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--cm-number, #116644)' },
  {
    tag: [tags.definition(tags.variableName), tags.function(tags.definition(tags.variableName))],
    color: 'var(--cm-def, #0000ff)'
  },
  { tag: [tags.special(tags.variableName), tags.local(tags.variableName)], color: 'var(--cm-variable-2, #0055aa)' },
  { tag: [tags.standard(tags.variableName), tags.self], color: 'var(--cm-builtin, #3300aa)' },
  { tag: [tags.typeName, tags.className], color: 'var(--cm-type, #008855)' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--cm-property, #0000cc)' },
  {
    tag: [tags.operator, tags.arithmeticOperator, tags.compareOperator, tags.logicOperator],
    color: 'var(--cm-operator, #981a1a)'
  },
  { tag: [tags.tagName], color: 'var(--cm-tag, #117700)' },
  { tag: [tags.atom], color: 'var(--cm-atom, #221199)' },
  { tag: [tags.bracket], color: 'var(--cm-bracket, #999977)' },
  { tag: [tags.meta, tags.processingInstruction], color: 'var(--cm-meta, #555555)' },
  { tag: tags.heading, color: 'var(--cm-keyword, #770088)', fontWeight: 'bold' },
  { tag: tags.link, color: 'var(--cm-string, #aa1111)', textDecoration: 'underline' },
  { tag: tags.invalid, color: '#ff0000' }
]);

export class CodeBlockView implements NodeView {
  dom: HTMLElement;
  private node: PMNode;
  private view: EditorView;
  private getPos: () => number | undefined;
  private cm: CMView;
  private langCompartment = new Compartment();
  private gutterCompartment = new Compartment();
  private highlightCompartment = new Compartment();
  /** The language resolved to a known CodeMirror language (decides `code` line-number mode). */
  private languageRecognized = false;
  private langInput: HTMLInputElement;
  /** Caption bar from `title="…"` in the info string; hidden when there is no title. */
  private titleBar: HTMLElement;
  private diagramPreview: HTMLElement;
  private diagramRenderTimer: number | null = null;
  private renderToken = 0;
  private lastDiagramSvg = '';
  private updatingFromPM = false;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;

    this.dom = document.createElement('div');
    this.dom.className = 'pm-block pm-fences';
    // Make CodeMirror its own editing host. Without this the code block was part of the outer
    // editor's contenteditable: a click focused the outer editor instead of CodeMirror, so the
    // caret was wrong and Backspace / typing were handled by the outer editor at its own
    // selection (deleting text elsewhere). Same as the other node views (math, html, image…).
    this.dom.setAttribute('contenteditable', 'false');
    this.dom.setAttribute('data-language', String(node.attrs.language ?? ''));
    if (node.attrs.meta) this.dom.setAttribute('data-meta', String(node.attrs.meta));

    const header = document.createElement('div');
    header.className = 'pm-fences-header';
    header.contentEditable = 'false';

    const fenceOpen = document.createElement('span');
    fenceOpen.className = 'pm-md-meta pm-fences-meta';
    fenceOpen.textContent = '```';

    this.langInput = document.createElement('input');
    this.langInput.type = 'text';
    this.langInput.className = 'pm-fences-lang-input';
    this.langInput.placeholder = t('code.languagePlaceholder');
    this.langInput.title = t('code.infoStringHint');
    this.setLangInputValue(joinInfoString(String(node.attrs.language ?? ''), String(node.attrs.meta ?? '')));

    header.append(fenceOpen, this.langInput);

    const cmHost = document.createElement('div');
    cmHost.className = 'pm-fences-cm-host';

    const footer = document.createElement('div');
    footer.className = 'pm-md-meta pm-fences-footer';
    footer.contentEditable = 'false';
    footer.textContent = '```';

    this.diagramPreview = document.createElement('div');
    this.diagramPreview.className = 'pm-diagram-preview';
    this.diagramPreview.contentEditable = 'false';
    this.diagramPreview.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.dom.classList.add('pm-md-focus');
      this.cm.focus();
    });

    this.titleBar = document.createElement('div');
    this.titleBar.className = 'pm-fences-title';
    this.titleBar.contentEditable = 'false';
    this.titleBar.hidden = true;
    this.titleBar.title = t('code.titleHint');
    // The title lives in the info string, so clicking it opens the info box to edit it.
    this.titleBar.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.dom.classList.add('pm-md-focus');
      this.langInput.focus();
      this.langInput.select();
    });

    this.dom.append(this.titleBar, header, cmHost, footer, this.diagramPreview);

    this.cm = new CMView({
      parent: cmHost,
      state: CMState.create({
        doc: node.textContent,
        extensions: [
          syntaxHighlighting(lightHighlight),
          this.langCompartment.of([]),
          this.gutterCompartment.of([]),
          this.highlightCompartment.of([]),
          // Read-only mode: the code can still be selected and copied, but only changes coming
          // from the document are let through. Checked per change, so it follows the outer
          // editor's `editable` without having to be told when that flips.
          CMState.changeFilter.of(() => this.updatingFromPM || this.view.editable),
          // Current-line tint; CSS only shows it while the block has focus.
          highlightActiveLine(),
          cmKeymap.of([...this.buildEscapeKeymap(), indentWithTab, ...appDefaultKeymap]),
          CMView.updateListener.of((update) => {
            if (update.focusChanged) {
              this.dom.classList.toggle('pm-md-focus', update.view.hasFocus);
              if (update.view.hasFocus) lastFocusedCode = update.view;
            }
            if (update.docChanged && !this.updatingFromPM) {
              this.forwardUpdateToPM();
              this.scheduleDiagramRender();
            }
          })
        ]
      })
    });

    this.bindLanguageInput();
    this.refreshDisplayOptions();
    void this.loadLanguage(String(node.attrs.language ?? ''));
    this.syncDiagramMode();
    window.addEventListener(THEME_CHANGED_EVENT, this.onThemeChanged);
    liveCodeBlocks.add(this);
  }

  private setLangInputValue(value: string): void {
    this.langInput.value = value;
    // Grow with the info string so options like `{2,4-6} showLineNumbers` stay readable.
    this.langInput.style.width = `${Math.min(40, Math.max(12, value.length + 2))}ch`;
  }

  /**
   * Re-applies line numbers and highlighted lines from the global mode, the info string meta
   * and whether the language was recognized.
   */
  refreshDisplayOptions(): void {
    const language = String(this.node.attrs.language ?? '');
    const options = parseCodeMeta(String(this.node.attrs.meta ?? ''));
    const show = shouldShowLineNumbers(
      {
        mode: lineNumberMode,
        recognizedLanguage: this.languageRecognized,
        isDiagram: isDiagramLanguage(language)
      },
      options
    );
    const start = options.start;
    this.titleBar.textContent = options.title ?? '';
    this.titleBar.hidden = !options.title;
    this.dom.classList.toggle('pm-fences-titled', Boolean(options.title));
    this.dom.classList.toggle('pm-fences-numbered', show);
    this.cm.dispatch({
      effects: [
        this.gutterCompartment.reconfigure(
          show ? [lineNumbers({ formatNumber: (n) => String(n + start - 1) }), highlightActiveLineGutter()] : []
        ),
        this.highlightCompartment.reconfigure(highlightedLines(options.highlight))
      ]
    });
  }

  private buildEscapeKeymap() {
    const maybeEscape =
      (unit: 'line' | 'char', dir: -1 | 1) =>
      (cmView: CMView): boolean => {
        const { state } = cmView;
        const sel = state.selection.main;
        if (!sel.empty) return false;
        const line = state.doc.lineAt(sel.head);

        if (unit === 'char') {
          if (dir === -1 && sel.head !== 0) return false;
          if (dir === 1 && sel.head !== state.doc.length) return false;
        } else {
          if (dir === -1 && line.number !== 1) return false;
          if (dir === 1 && line.number !== state.doc.lines) return false;
        }

        const pos = this.getPos();
        if (typeof pos !== 'number') return false;
        const targetPos = dir === -1 ? pos : pos + this.node.nodeSize;
        const selection = Selection.near(this.view.state.doc.resolve(targetPos), dir);
        this.view.dispatch(this.view.state.tr.setSelection(selection).scrollIntoView());
        this.view.focus();
        return true;
      };

    return [
      { key: 'ArrowUp', run: maybeEscape('line', -1) },
      { key: 'ArrowDown', run: maybeEscape('line', 1) },
      { key: 'ArrowLeft', run: maybeEscape('char', -1) },
      { key: 'ArrowRight', run: maybeEscape('char', 1) },
      {
        key: 'Mod-Enter',
        run: () => {
          if (!this.view.editable) return false;
          if (!exitCode(this.view.state, this.view.dispatch)) return false;
          this.view.focus();
          return true;
        }
      },
      {
        key: 'Backspace',
        run: (cmView: CMView) => {
          if (cmView.composing || !this.view.editable) return false;
          if (cmView.state.doc.length === 0) {
            const pos = this.getPos();
            if (typeof pos !== 'number') return false;
            const tr = this.view.state.tr.setBlockType(
              pos,
              pos + this.node.nodeSize,
              this.view.state.schema.nodes.paragraph
            );
            this.view.dispatch(tr);
            this.view.focus();
            return true;
          }
          return false;
        }
      }
    ];
  }

  private bindLanguageInput(): void {
    const commitLang = () => {
      if (!this.view.editable) {
        // Read-only mode: put the box back to what the document says.
        this.setLangInputValue(
          joinInfoString(String(this.node.attrs.language ?? ''), String(this.node.attrs.meta ?? ''))
        );
        return;
      }
      // The box edits the whole info string: `python {2,4-6} showLineNumbers`.
      const { language: lang, meta } = splitInfoString(this.langInput.value);
      const pos = this.getPos();
      if (
        typeof pos === 'number' &&
        (lang !== this.node.attrs.language || meta !== String(this.node.attrs.meta ?? ''))
      ) {
        this.view.dispatch(
          this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, language: lang, meta })
        );
      }
      this.setLangInputValue(joinInfoString(lang, meta));
      void this.loadLanguage(lang);
      this.syncDiagramMode();
    };

    this.langInput.addEventListener('focus', () => {
      this.langInput.readOnly = !this.view.editable;
    });
    this.langInput.addEventListener('input', () => this.setLangInputValue(this.langInput.value));
    this.langInput.addEventListener('change', commitLang);
    this.langInput.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        commitLang();
        this.cm.focus();
      }
    });
  }

  private setLanguageRecognized(recognized: boolean): void {
    if (recognized === this.languageRecognized) return;
    this.languageRecognized = recognized;
    this.refreshDisplayOptions();
  }

  private async loadLanguage(lang: string): Promise<void> {
    const found = lang ? resolveCodeLanguage(languages, lang) : null;
    // Decided synchronously so `code` line-number mode does not wait for the grammar to load.
    this.setLanguageRecognized(found !== null);
    if (!found) {
      this.cm.dispatch({ effects: this.langCompartment.reconfigure([]) });
      return;
    }
    try {
      const support = await found.load();
      // The language may have changed while the grammar was loading.
      if (String(this.node.attrs.language ?? '') !== lang) return;
      this.cm.dispatch({ effects: this.langCompartment.reconfigure(support) });
    } catch {
      // Ignore unavailable language mode
    }
  }

  private forwardUpdateToPM(): void {
    const pos = this.getPos();
    if (typeof pos !== 'number') return;
    const newText = this.cm.state.doc.toString();
    const curText = this.node.textContent;
    if (newText === curText) return;
    if (!this.view.editable) {
      // A change that got past the filter (e.g. dispatched with `filter: false`) must not reach
      // a read-only document: put the code back.
      this.updatingFromPM = true;
      this.cm.dispatch({ changes: { from: 0, to: newText.length, insert: curText } });
      this.updatingFromPM = false;
      return;
    }

    const start = pos + 1;
    const { from, to, diff } = computeMinimalDiff(curText, newText);
    const tr = this.view.state.tr;
    if (diff) {
      tr.replaceWith(start + from, start + to, this.view.state.schema.text(diff));
    } else {
      tr.delete(start + from, start + to);
    }
    this.view.dispatch(tr);
  }

  setSelection(anchor: number, head: number): void {
    this.cm.focus();
    this.updatingFromPM = true;
    this.cm.dispatch({
      selection: { anchor, head }
    });
    this.updatingFromPM = false;
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    const prevLang = this.node.attrs.language;
    const prevMeta = this.node.attrs.meta;
    this.node = node;

    const nextLang = String(node.attrs.language ?? '');
    const nextMeta = String(node.attrs.meta ?? '');
    if (prevLang !== node.attrs.language || prevMeta !== node.attrs.meta) {
      if (document.activeElement !== this.langInput) {
        this.setLangInputValue(joinInfoString(nextLang, nextMeta));
      }
      this.dom.setAttribute('data-language', nextLang);
      if (nextMeta) this.dom.setAttribute('data-meta', nextMeta);
      else this.dom.removeAttribute('data-meta');
    }
    if (prevLang !== node.attrs.language) {
      void this.loadLanguage(nextLang);
    }
    if (prevMeta !== node.attrs.meta) {
      this.refreshDisplayOptions();
    }

    const cmText = this.cm.state.doc.toString();
    const pmText = node.textContent;
    if (cmText !== pmText) {
      this.updatingFromPM = true;
      const { from, to, diff } = computeMinimalDiff(cmText, pmText);
      this.cm.dispatch({
        changes: { from, to, insert: diff }
      });
      this.updatingFromPM = false;
    }
    this.syncDiagramMode();
    return true;
  }

  private scheduleDiagramRender(): void {
    if (this.diagramRenderTimer !== null) {
      window.clearTimeout(this.diagramRenderTimer);
    }
    this.diagramRenderTimer = window.setTimeout(() => {
      void this.renderDiagram();
    }, 180);
  }

  private syncDiagramMode(): void {
    const lang = String(this.node.attrs.language ?? '');
    const active = diagramsEnabled && isDiagramLanguage(lang);
    this.dom.classList.toggle('pm-diagram-block', active);
    if (active) {
      void this.renderDiagram();
    } else {
      this.lastDiagramSvg = '';
      this.diagramPreview.innerHTML = '';
    }
  }

  private async renderDiagram(): Promise<void> {
    const lang = String(this.node.attrs.language ?? '');
    if (!diagramsEnabled || !isDiagramLanguage(lang)) return;
    const token = ++this.renderToken;
    const { svg } = await renderDiagramToSvg(
      lang,
      this.cm.state.doc.toString(),
      isDarkThemeActive() ? 'dark' : 'default'
    );
    if (token !== this.renderToken) return;
    // Avoid resetting identical SVG on every editor transaction (flicker, lost scroll position)
    if (this.lastDiagramSvg === svg) return;
    this.lastDiagramSvg = svg;
    this.diagramPreview.innerHTML = svg;
  }

  private readonly onThemeChanged = () => {
    this.lastDiagramSvg = '';
    void this.renderDiagram();
  };

  selectNode(): void {
    this.dom.classList.add('pm-md-focus');
    this.cm.focus();
  }

  deselectNode(): void {
    this.dom.classList.remove('pm-md-focus');
  }

  stopEvent(event: Event): boolean {
    return this.dom.contains(event.target as Node);
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    liveCodeBlocks.delete(this);
    window.removeEventListener(THEME_CHANGED_EVENT, this.onThemeChanged);
    if (this.diagramRenderTimer !== null) {
      window.clearTimeout(this.diagramRenderTimer);
    }
    this.cm.destroy();
  }
}

function computeMinimalDiff(oldText: string, newText: string): { from: number; to: number; diff: string } {
  let start = 0;
  const minLen = Math.min(oldText.length, newText.length);
  while (start < minLen && oldText[start] === newText[start]) start++;

  let oldEnd = oldText.length;
  let newEnd = newText.length;
  while (oldEnd > start && newEnd > start && oldText[oldEnd - 1] === newText[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }

  return {
    from: start,
    to: oldEnd,
    diff: newText.slice(start, newEnd)
  };
}

export function enterCodeBlockFromOutside(dir: -1 | 1) {
  return (state: EditorView['state'], dispatch?: EditorView['dispatch']): boolean => {
    const { selection } = state;
    if (!selection.empty) return false;
    const { $from } = selection;
    const isAtEdge = dir === -1 ? $from.parentOffset === 0 : $from.parentOffset === $from.parent.content.size;
    if (!isAtEdge) return false;

    const adjacentPos = dir === -1 ? $from.before() - 1 : $from.after() + 1;
    if (adjacentPos < 0 || adjacentPos > state.doc.content.size) return false;
    const $adj = state.doc.resolve(adjacentPos);
    const candidate = dir === -1 ? $adj.nodeBefore : $adj.nodeAfter;
    if (!candidate || candidate.type.name !== 'code_block') return false;

    if (dispatch) {
      const targetPos = dir === -1 ? adjacentPos - 1 : adjacentPos + 1;
      dispatch(state.tr.setSelection(TextSelection.create(state.doc, targetPos)));
    }
    return true;
  };
}
