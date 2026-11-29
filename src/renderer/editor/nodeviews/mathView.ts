/**
 * @fileoverview Inline (`$...$`) and Block (`$$...$$`) LaTeX math NodeViews powered by
 * MathJax 4 SVG rendering with floating live preview popover.
 */

import { t } from '../../../shared/i18n';
import { history as cmHistory, historyKeymap } from '@codemirror/commands';
import { appDefaultKeymap } from '../cmKeymaps';
import { StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { EditorState as CMState } from '@codemirror/state';
import { EditorView as CMView, keymap as cmKeymap, placeholder as cmPlaceholder } from '@codemirror/view';
import { DocNode as PMNode, EditorView, NodeView, TextSelection } from '../../../core/editor';
import { lightHighlight } from './codeBlockView';
import {
  countNumberedEquations,
  getCachedMathSvg,
  isMathAutoNumberingEnabled,
  renderMathToSvgHtml
} from '../math/mathjaxEngine';

/** LaTeX of the math node the user most recently clicked or edited. */
let lastActiveMath: { latex: string; display: boolean } | null = null;

export function getLastActiveMath(): { latex: string; display: boolean } | null {
  return lastActiveMath;
}

function ensureInlinePreviewPopover(): HTMLElement {
  let pop = document.getElementById('pm-math-inline-preview');
  if (!pop) {
    pop = document.createElement('div');
    pop.id = 'pm-math-inline-preview';
    pop.className = 'pm-math-popover';
    pop.style.display = 'none';
    const content = document.createElement('div');
    content.id = 'pm-math-inline-preview-content';
    pop.appendChild(content);
    document.body.appendChild(pop);
  }
  return pop;
}

function positionPopover(anchor: HTMLElement, pop: HTMLElement): void {
  const rect = anchor.getBoundingClientRect();
  pop.style.display = 'block';
  pop.style.left = `${Math.max(8, rect.left + window.scrollX)}px`;
  pop.style.top = `${rect.bottom + window.scrollY + 6}px`;
}

export class InlineMathView implements NodeView {
  dom: HTMLElement;
  private node: PMNode;
  private view: EditorView;
  private getPos: () => number | undefined;
  private renderedEl: HTMLElement;
  private editWrap: HTMLElement;
  private inputEl: HTMLInputElement;
  private editing = false;
  private renderToken = 0;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;

    this.dom = document.createElement('span');
    this.dom.className = 'pm-inline-math';
    this.dom.setAttribute('data-inline-math', 'true');
    this.dom.setAttribute('data-latex', String(node.attrs.latex ?? ''));
    this.dom.contentEditable = 'false';

    this.renderedEl = document.createElement('span');
    this.renderedEl.className = 'pm-inline-math-rendered';

    this.editWrap = document.createElement('span');
    this.editWrap.className = 'pm-inline-math-editor';

    const before = document.createElement('span');
    before.className = 'pm-md-meta pm-md-before';
    before.textContent = '$';

    this.inputEl = document.createElement('input');
    this.inputEl.type = 'text';
    this.inputEl.className = 'pm-inline-math-input';
    this.inputEl.value = String(node.attrs.latex ?? '');
    this.syncInputWidth();

    const after = document.createElement('span');
    after.className = 'pm-md-meta pm-md-after';
    after.textContent = '$';

    this.editWrap.append(before, this.inputEl, after);
    this.dom.append(this.renderedEl, this.editWrap);

    this.bindEvents();
    void this.renderPreview();
  }

  private syncInputWidth(): void {
    const len = Math.max(3, this.inputEl.value.length + 1);
    this.inputEl.style.width = `${len}ch`;
  }

  private bindEvents(): void {
    this.renderedEl.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.enterEdit();
    });

    this.inputEl.addEventListener('input', () => {
      this.syncInputWidth();
      this.commitLatex(this.inputEl.value, false);
      void this.updateFloatingPopover(this.inputEl.value);
    });

    this.inputEl.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        this.exitEdit(true);
      } else if (e.key === 'ArrowRight' && this.inputEl.selectionStart === this.inputEl.value.length) {
        e.preventDefault();
        this.exitEdit(true, 1);
      } else if (e.key === 'ArrowLeft' && this.inputEl.selectionStart === 0) {
        e.preventDefault();
        this.exitEdit(true, -1);
      }
    });

    this.inputEl.addEventListener('blur', () => {
      if (this.editing) {
        this.exitEdit(false);
      }
    });
  }

  private enterEdit(): void {
    this.editing = true;
    lastActiveMath = { latex: String(this.node.attrs.latex ?? ''), display: false };
    this.dom.classList.add('pm-md-expand');
    this.inputEl.value = String(this.node.attrs.latex ?? '');
    this.syncInputWidth();
    this.inputEl.focus();
    this.inputEl.select();
    void this.updateFloatingPopover(this.inputEl.value);
  }

  private exitEdit(refocusEditor: boolean, dir: -1 | 1 = 1): void {
    this.editing = false;
    this.dom.classList.remove('pm-md-expand');
    this.commitLatex(this.inputEl.value, true);
    const pop = document.getElementById('pm-math-inline-preview');
    if (pop) pop.style.display = 'none';

    if (refocusEditor) {
      const pos = this.getPos();
      if (typeof pos === 'number') {
        const targetPos = dir > 0 ? pos + this.node.nodeSize : pos;
        const clamped = Math.max(0, Math.min(targetPos, this.view.state.doc.content.size));
        this.view.dispatch(
          this.view.state.tr.setSelection(TextSelection.near(this.view.state.doc.resolve(clamped)))
        );
      }
      this.view.focus();
    }
  }

  private commitLatex(latex: string, reRender: boolean): void {
    const pos = this.getPos();
    if (typeof pos !== 'number') return;
    if (latex !== this.node.attrs.latex) {
      this.view.dispatch(
        this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, latex })
      );
    }
    if (reRender) {
      void this.renderPreview();
    }
  }

  private async updateFloatingPopover(latex: string): Promise<void> {
    const pop = ensureInlinePreviewPopover();
    const contentEl = pop.querySelector('#pm-math-inline-preview-content') as HTMLElement;
    const { html } = await renderMathToSvgHtml(latex, false);
    if (!this.editing) return;
    contentEl.innerHTML = html;
    positionPopover(this.dom, pop);
  }

  private async renderPreview(): Promise<void> {
    const latex = String(this.node.attrs.latex ?? '');
    this.dom.setAttribute('data-latex', latex);
    const cached = getCachedMathSvg(latex.trim(), false);
    if (cached) {
      this.renderedEl.innerHTML = cached;
      return;
    }
    const token = ++this.renderToken;
    this.renderedEl.textContent = `$${latex}$`;
    const { html } = await renderMathToSvgHtml(latex, false);
    if (token !== this.renderToken) return;
    this.renderedEl.innerHTML = html;
  }

  selectNode(): void {
    this.dom.classList.add('ProseMirror-selectednode');
    this.enterEdit();
  }

  deselectNode(): void {
    this.dom.classList.remove('ProseMirror-selectednode');
    if (this.editing) {
      this.exitEdit(false);
    }
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    const latex = String(node.attrs.latex ?? '');
    if (this.inputEl.value !== latex) {
      this.inputEl.value = latex;
      this.syncInputWidth();
    }
    void this.renderPreview();
    return true;
  }

  stopEvent(event: Event): boolean {
    return event.target === this.inputEl || this.editWrap.contains(event.target as Node);
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    const pop = document.getElementById('pm-math-inline-preview');
    if (pop && this.editing) pop.style.display = 'none';
  }
}

export class MathBlockView implements NodeView {
  dom: HTMLElement;
  private node: PMNode;
  private view: EditorView;
  private getPos: () => number | undefined;
  private editorPanel: HTMLElement;
  private cm: CMView;
  private previewEl: HTMLElement;
  private editing = false;
  private renderToken = 0;
  private updatingFromPM = false;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;

    this.dom = document.createElement('div');
    this.dom.className = 'pm-block pm-math-block';
    this.dom.setAttribute('data-math-block', 'true');
    this.dom.contentEditable = 'false';

    this.editorPanel = document.createElement('div');
    this.editorPanel.className = 'pm-mathblock-editor';

    // label in the top-right corner: "수식 ✓" (✓ finishes editing)
    const label = document.createElement('div');
    label.className = 'pm-mathblock-label';
    const labelText = document.createElement('span');
    labelText.textContent = t('math.label');
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'pm-mathblock-done';
    doneBtn.title = t('math.done');
    doneBtn.textContent = '✓';
    doneBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.exitEdit(true);
    });
    label.append(labelText, doneBtn);

    const before = document.createElement('div');
    before.className = 'pm-mathblock-fence';
    before.textContent = '$$';

    const cmHost = document.createElement('div');
    cmHost.className = 'pm-mathblock-cm';

    const after = document.createElement('div');
    after.className = 'pm-mathblock-fence';
    after.textContent = '$$';

    this.editorPanel.append(label, before, cmHost, after);

    this.previewEl = document.createElement('div');
    this.previewEl.className = 'pm-mathblock-preview';

    this.dom.append(this.editorPanel, this.previewEl);

    this.cm = new CMView({
      parent: cmHost,
      state: CMState.create({
        doc: String(node.attrs.latex ?? ''),
        extensions: [
          StreamLanguage.define(stex),
          syntaxHighlighting(lightHighlight),
          cmHistory(),
          CMView.lineWrapping,
          cmPlaceholder(t('math.placeholder')),
          cmKeymap.of([...this.buildKeymap(), ...historyKeymap, ...appDefaultKeymap]),
          CMView.updateListener.of((update) => {
            if (update.docChanged && !this.updatingFromPM) {
              this.commitLatex(update.state.doc.toString());
              void this.renderPreview();
            }
            if (update.focusChanged && !update.view.hasFocus && this.editing) {
              // Defer: focus may be moving to the ✓ button or back into the editor
              setTimeout(() => {
                if (this.editing && !this.cm.hasFocus) this.exitEdit(false);
              }, 0);
            }
          })
        ]
      })
    });

    this.previewEl.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.enterEdit();
    });

    void this.renderPreview();
    if (!String(node.attrs.latex ?? '').trim()) {
      queueMicrotask(() => this.enterEdit());
    }
  }

  private buildKeymap() {
    const leave = (dir: -1 | 1) => (cmView: CMView): boolean => {
      const sel = cmView.state.selection.main;
      if (!sel.empty) return false;
      const line = cmView.state.doc.lineAt(sel.head);
      if (dir === -1 && line.number !== 1) return false;
      if (dir === 1 && line.number !== cmView.state.doc.lines) return false;
      this.exitEdit(true, dir);
      return true;
    };
    const finish = (): boolean => {
      this.exitEdit(true);
      return true;
    };
    return [
      { key: 'Escape', run: finish },
      { key: 'Mod-Enter', run: finish },
      { key: 'ArrowUp', run: leave(-1) },
      { key: 'ArrowDown', run: leave(1) }
    ];
  }

  private enterEdit(): void {
    if (this.editing) return;
    this.editing = true;
    lastActiveMath = { latex: String(this.node.attrs.latex ?? ''), display: true };
    this.dom.classList.add('pm-md-focus', 'pm-md-expand');
    const latex = String(this.node.attrs.latex ?? '');
    if (this.cm.state.doc.toString() !== latex) this.setCmText(latex);
    this.cm.focus();
  }

  private exitEdit(refocusEditor: boolean, dir: -1 | 1 = 1): void {
    if (!this.editing) return;
    this.editing = false;
    this.dom.classList.remove('pm-md-focus', 'pm-md-expand');
    this.commitLatex(this.cm.state.doc.toString());
    void this.renderPreview();

    if (refocusEditor) {
      const pos = this.getPos();
      if (typeof pos === 'number') {
        const target = dir === -1 ? pos : Math.min(pos + this.node.nodeSize, this.view.state.doc.content.size);
        this.view.dispatch(
          this.view.state.tr.setSelection(TextSelection.near(this.view.state.doc.resolve(target), dir))
        );
      }
      this.view.focus();
    }
  }

  private setCmText(text: string): void {
    this.updatingFromPM = true;
    this.cm.dispatch({ changes: { from: 0, to: this.cm.state.doc.length, insert: text } });
    this.updatingFromPM = false;
  }

  private commitLatex(latex: string): void {
    if (lastActiveMath && lastActiveMath.display) lastActiveMath = { latex, display: true };
    const pos = this.getPos();
    if (typeof pos !== 'number') return;
    if (latex !== this.node.attrs.latex) {
      this.view.dispatch(
        this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, latex })
      );
    }
  }

  private async renderPreview(): Promise<void> {
    const latex = String(this.node.attrs.latex ?? '');
    this.dom.setAttribute('data-latex', latex);
    const startNumber = this.equationStartNumber();
    const cached = getCachedMathSvg(latex.trim(), true, startNumber);
    if (cached) {
      if (this.previewEl.innerHTML !== cached) this.previewEl.innerHTML = cached;
      return;
    }
    const token = ++this.renderToken;
    const { html } = await renderMathToSvgHtml(latex, true, { startNumber });
    if (token !== this.renderToken) return;
    this.previewEl.innerHTML = html;
  }

  /** Number of auto-numbered equations in math blocks before this one (document order). */
  private equationStartNumber(): number {
    if (!isMathAutoNumberingEnabled()) return 0;
    const pos = this.getPos();
    if (typeof pos !== 'number') return 0;
    let count = 0;
    this.view.state.doc.descendants((node, nodePos) => {
      if (nodePos >= pos) return false;
      if (node.type.name === 'math_block') {
        count += countNumberedEquations(String(node.attrs.latex ?? ''));
        return false;
      }
      return true;
    });
    return count;
  }

  selectNode(): void {
    this.dom.classList.add('ProseMirror-selectednode');
    this.enterEdit();
  }

  deselectNode(): void {
    this.dom.classList.remove('ProseMirror-selectednode');
    if (this.editing) this.exitEdit(false);
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    const latex = String(node.attrs.latex ?? '');
    if (this.cm.state.doc.toString() !== latex) this.setCmText(latex);
    void this.renderPreview();
    return true;
  }

  stopEvent(event: Event): boolean {
    return this.editorPanel.contains(event.target as Node);
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.cm.destroy();
  }
}
