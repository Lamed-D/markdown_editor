/**
 * @fileoverview NodeViews for Block HTML (`<video>`, `<iframe>`, `<details>`, `<div>`, comments)
 * and Inline HTML (`<span style=...>`, `<kbd>`, etc.) with sanitized rendering and click-to-edit source.
 */

import { t } from '../../../shared/i18n';
import { DocNode as PMNode, EditorView, NodeView, TextSelection } from '../../../core/editor';
import { sanitizeRichHtml } from '../../../shared/htmlSanitize';

let inlineHtmlEnabled = true;

export function setInlineHtmlRenderEnabled(enabled: boolean): void {
  inlineHtmlEnabled = enabled;
}

export class HtmlBlockView implements NodeView {
  dom: HTMLElement;
  private node: PMNode;
  private view: EditorView;
  private getPos: () => number | undefined;
  private editorWrap: HTMLElement;
  private textarea: HTMLTextAreaElement;
  private previewWrap: HTMLElement;
  private editBtn: HTMLButtonElement;
  private editing = false;
  /** What the preview currently shows; unchanged input must not rebuild it (reloads iframes/videos). */
  private renderedKey: string | null = null;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;

    this.dom = document.createElement('div');
    this.dom.className = 'pm-block pm-html-block';
    this.dom.setAttribute('data-html-block', 'true');
    this.dom.contentEditable = 'false';

    const header = document.createElement('div');
    header.className = 'pm-html-block-header';

    const badge = document.createElement('span');
    badge.className = 'pm-html-badge';
    badge.textContent = 'HTML';

    this.editBtn = document.createElement('button');
    this.editBtn.type = 'button';
    this.editBtn.className = 'pm-html-edit-btn';
    this.editBtn.textContent = t('html.edit');

    header.append(badge, this.editBtn);

    this.editorWrap = document.createElement('div');
    this.editorWrap.className = 'pm-html-block-editor';

    this.textarea = document.createElement('textarea');
    this.textarea.className = 'pm-html-block-textarea';
    const raw = String(node.attrs.html ?? '');
    this.textarea.value = raw;
    this.textarea.rows = Math.max(2, raw.split('\n').length);
    this.editorWrap.appendChild(this.textarea);

    this.previewWrap = document.createElement('div');
    this.previewWrap.className = 'pm-html-block-preview';

    this.dom.append(header, this.editorWrap, this.previewWrap);
    this.renderPreview();
    this.bindEvents();
  }

  private renderPreview(): void {
    const raw = String(this.node.attrs.html ?? '');
    const rootUrl = this.documentRootUrl();
    const key = `${inlineHtmlEnabled ? 1 : 0}|${rootUrl ?? ''}|${raw}`;
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    this.dom.setAttribute('data-html', raw);
    const trimmed = raw.trim();
    if (!inlineHtmlEnabled) {
      this.previewWrap.textContent = raw;
      return;
    }
    if (trimmed.startsWith('<!--') && trimmed.endsWith('-->')) {
      this.previewWrap.innerHTML = '';
      const commentBox = document.createElement('div');
      commentBox.className = 'pm-html-comment';
      commentBox.textContent = trimmed;
      this.previewWrap.appendChild(commentBox);
      return;
    }
    this.previewWrap.innerHTML = sanitizeRichHtml(raw);
    this.resolveNestedImages(rootUrl);
  }

  /** `root-url` from the front matter, which relative image paths are resolved against. */
  private documentRootUrl(): string | null {
    const first = this.view.state.doc.firstChild;
    return first?.type.name === 'front_matter'
      ? (/^(?:[\w]+-)?root-url\s*:\s*(.+)$/m.exec(String(first.attrs.yaml ?? ''))?.[1]?.trim().replace(/^["']|["']$/g, '') ?? null)
      : null;
  }

  private resolveNestedImages(rootUrl: string | null): void {
    const imgs = Array.from(this.previewWrap.querySelectorAll('img'));
    if (imgs.length === 0) return;
    for (const img of imgs) {
      img.referrerPolicy = 'no-referrer';
      const rawSrc = img.getAttribute('src') ?? '';
      if (rawSrc && window.editorAPI?.resolveImageSrc && !/^(https?:|data:|blob:|mdlocal:)/i.test(rawSrc)) {
        void window.editorAPI.resolveImageSrc(rawSrc, rootUrl).then((resolved) => {
          if (resolved) img.src = resolved;
        });
      }
    }
  }

  private bindEvents(): void {
    this.editBtn.addEventListener('mousedown', (e) => e.preventDefault());
    this.editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.editing) {
        this.exitEdit(true);
      } else {
        this.enterEdit();
      }
    });

    this.previewWrap.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.enterEdit();
    });

    this.textarea.addEventListener('input', () => {
      this.textarea.rows = Math.max(2, this.textarea.value.split('\n').length);
      this.commitHtml(this.textarea.value);
      this.renderPreview();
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

  private commitHtml(html: string): void {
    const pos = this.getPos();
    if (typeof pos !== 'number') return;
    if (html !== this.node.attrs.html) {
      this.view.dispatch(
        this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, html })
      );
    }
  }

  private enterEdit(): void {
    this.editing = true;
    this.dom.classList.add('pm-md-focus', 'pm-md-expand');
    this.editBtn.textContent = t('html.preview');
    this.textarea.value = String(this.node.attrs.html ?? '');
    this.textarea.rows = Math.max(2, this.textarea.value.split('\n').length);
    this.textarea.focus();
  }

  private exitEdit(refocus: boolean): void {
    this.editing = false;
    this.dom.classList.remove('pm-md-focus', 'pm-md-expand');
    this.editBtn.textContent = t('html.edit');
    this.commitHtml(this.textarea.value);
    this.renderPreview();
    if (refocus) {
      const pos = this.getPos();
      if (typeof pos === 'number') {
        const after = Math.min(pos + this.node.nodeSize, this.view.state.doc.content.size);
        this.view.dispatch(
          this.view.state.tr.setSelection(TextSelection.near(this.view.state.doc.resolve(after)))
        );
      }
      this.view.focus();
    }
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
    const html = String(node.attrs.html ?? '');
    if (this.textarea.value !== html) {
      this.textarea.value = html;
      this.textarea.rows = Math.max(2, html.split('\n').length);
    }
    this.renderPreview();
    return true;
  }

  stopEvent(event: Event): boolean {
    return event.target === this.textarea || event.target === this.editBtn || this.editorWrap.contains(event.target as Node);
  }

  ignoreMutation(): boolean {
    return true;
  }
}

export class HtmlInlineView implements NodeView {
  dom: HTMLElement;
  private node: PMNode;
  private view: EditorView;
  private getPos: () => number | undefined;
  private renderedEl: HTMLElement;
  private inputEl: HTMLInputElement;
  private editing = false;
  private renderedKey: string | null = null;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;

    this.dom = document.createElement('span');
    this.dom.className = 'pm-html-inline';
    this.dom.setAttribute('data-html-inline', 'true');
    this.dom.contentEditable = 'false';

    this.renderedEl = document.createElement('span');
    this.renderedEl.className = 'pm-html-inline-rendered';

    this.inputEl = document.createElement('input');
    this.inputEl.type = 'text';
    this.inputEl.className = 'pm-html-inline-input';
    this.inputEl.value = String(node.attrs.html ?? '');
    this.syncWidth();

    this.dom.append(this.renderedEl, this.inputEl);
    this.renderPreview();
    this.bindEvents();
  }

  private syncWidth(): void {
    this.inputEl.style.width = `${Math.max(8, this.inputEl.value.length + 2)}ch`;
  }

  private renderPreview(): void {
    const raw = String(this.node.attrs.html ?? '');
    const key = `${inlineHtmlEnabled ? 1 : 0}|${raw}`;
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    this.dom.setAttribute('data-html', raw);
    if (!inlineHtmlEnabled) {
      this.renderedEl.textContent = raw;
      return;
    }
    const trimmed = raw.trim();
    if (trimmed.startsWith('<!--') && trimmed.endsWith('-->')) {
      this.renderedEl.innerHTML = '';
      const pill = document.createElement('span');
      pill.className = 'pm-html-comment-inline';
      pill.textContent = trimmed;
      this.renderedEl.appendChild(pill);
      return;
    }
    this.renderedEl.innerHTML = sanitizeRichHtml(raw);
  }

  private bindEvents(): void {
    this.renderedEl.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.enterEdit();
    });

    this.inputEl.addEventListener('input', () => {
      this.syncWidth();
      this.commit(this.inputEl.value);
    });

    this.inputEl.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        this.exitEdit(true);
      }
    });

    this.inputEl.addEventListener('blur', () => {
      if (this.editing) this.exitEdit(false);
    });
  }

  private commit(html: string): void {
    const pos = this.getPos();
    if (typeof pos !== 'number') return;
    if (html !== this.node.attrs.html) {
      this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, html }));
    }
  }

  private enterEdit(): void {
    this.editing = true;
    this.dom.classList.add('pm-md-expand');
    this.inputEl.value = String(this.node.attrs.html ?? '');
    this.syncWidth();
    this.inputEl.focus();
    this.inputEl.select();
  }

  private exitEdit(refocus: boolean): void {
    this.editing = false;
    this.dom.classList.remove('pm-md-expand');
    this.commit(this.inputEl.value);
    this.renderPreview();
    if (refocus) {
      const pos = this.getPos();
      if (typeof pos === 'number') {
        const after = Math.min(pos + this.node.nodeSize, this.view.state.doc.content.size);
        this.view.dispatch(
          this.view.state.tr.setSelection(TextSelection.near(this.view.state.doc.resolve(after)))
        );
      }
      this.view.focus();
    }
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
    const html = String(node.attrs.html ?? '');
    if (this.inputEl.value !== html) {
      this.inputEl.value = html;
      this.syncWidth();
    }
    this.renderPreview();
    return true;
  }

  stopEvent(event: Event): boolean {
    return event.target === this.inputEl;
  }

  ignoreMutation(): boolean {
    return true;
  }
}
