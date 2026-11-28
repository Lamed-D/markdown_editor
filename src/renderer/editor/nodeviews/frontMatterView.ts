/**
 * @fileoverview YAML Front Matter (`--- ... ---`) NodeView supporting collapsed preview
 * and click-to-edit expansion.
 */

import { t } from '../../../shared/i18n';
import { DocNode as PMNode, EditorView, NodeView, TextSelection } from '../../../core/editor';

export class FrontMatterView implements NodeView {
  dom: HTMLElement;
  private node: PMNode;
  private view: EditorView;
  private getPos: () => number | undefined;
  private textarea: HTMLTextAreaElement;
  private previewEl: HTMLElement;
  private editing = false;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;

    this.dom = document.createElement('div');
    this.dom.className = 'pm-block pm-front-matter-wrap';
    this.dom.contentEditable = 'false';

    const header = document.createElement('div');
    header.className = 'pm-front-matter-header';
    header.innerHTML = '<span class="pm-md-meta">---</span><span class="pm-front-matter-badge"></span>';
    header.querySelector('.pm-front-matter-badge')!.textContent = t('frontMatter.badge');

    this.textarea = document.createElement('textarea');
    this.textarea.className = 'pm-front-matter-textarea';
    this.textarea.placeholder = t('frontMatter.placeholder');
    this.textarea.value = String(node.attrs.yaml ?? '');
    this.syncRows();

    const footer = document.createElement('div');
    footer.className = 'pm-md-meta pm-front-matter-footer';
    footer.textContent = '---';

    this.previewEl = document.createElement('div');
    this.previewEl.className = 'pm-front-matter-preview';
    this.renderPreview();

    this.dom.append(header, this.previewEl, this.textarea, footer);
    this.bindEvents();
  }

  private syncRows(): void {
    this.textarea.rows = Math.max(2, this.textarea.value.split('\n').length);
  }

  private renderPreview(): void {
    const raw = String(this.node.attrs.yaml ?? '').trim();
    this.previewEl.textContent = raw || t('frontMatter.empty');
  }

  private bindEvents(): void {
    this.dom.addEventListener('mousedown', (e) => {
      if (e.target === this.textarea) return;
      e.preventDefault();
      e.stopPropagation();
      this.enterEdit();
    });

    this.textarea.addEventListener('input', () => {
      this.syncRows();
      const pos = this.getPos();
      if (typeof pos === 'number') {
        this.view.dispatch(
          this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, yaml: this.textarea.value })
        );
      }
    });

    this.textarea.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
        e.preventDefault();
        this.exitEdit(true);
      }
    });

    this.textarea.addEventListener('blur', () => {
      if (this.editing) this.exitEdit(false);
    });
  }

  private enterEdit(): void {
    this.editing = true;
    this.dom.classList.add('pm-md-focus', 'pm-md-expand');
    this.textarea.value = String(this.node.attrs.yaml ?? '');
    this.syncRows();
    this.textarea.focus();
  }

  private exitEdit(refocus: boolean): void {
    this.editing = false;
    this.dom.classList.remove('pm-md-focus', 'pm-md-expand');
    this.renderPreview();
    if (refocus) {
      const pos = this.getPos();
      if (typeof pos === 'number') {
        const nextPos = Math.min(pos + this.node.nodeSize, this.view.state.doc.content.size);
        this.view.dispatch(
          this.view.state.tr.setSelection(TextSelection.near(this.view.state.doc.resolve(nextPos)))
        );
      }
      this.view.focus();
    }
  }

  selectNode(): void {
    this.enterEdit();
  }

  deselectNode(): void {
    this.exitEdit(false);
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    const yaml = String(node.attrs.yaml ?? '');
    if (this.textarea.value !== yaml) {
      this.textarea.value = yaml;
      this.syncRows();
    }
    this.renderPreview();
    return true;
  }

  stopEvent(event: Event): boolean {
    return event.target === this.textarea || this.dom.contains(event.target as Node);
  }

  ignoreMutation(): boolean {
    return true;
  }
}
