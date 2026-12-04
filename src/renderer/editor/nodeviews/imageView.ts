/**
 * @fileoverview Inline image NodeView:
 * displays `<img>` by default, reveals editable `![alt](src)` bar + zoom/syntax/copy/upload
 * actions on click/error, supports drag-resizing width, and resolves `root-url` / relative paths.
 */

import { t } from '../../../shared/i18n';
import { DocNode as PMNode, EditorView, NodeView, TextSelection } from '../../../core/editor';

export class ImageView implements NodeView {
  dom: HTMLElement;
  private node: PMNode;
  private view: EditorView;
  private getPos: () => number | undefined;
  private getBaseFilePath?: () => string | null;
  private imgEl: HTMLImageElement;
  private imgWrap: HTMLElement;
  private resizeHandle: HTMLElement;
  private metaBar: HTMLElement;
  private actionBar: HTMLElement;
  private altInput: HTMLInputElement;
  private srcInput: HTMLInputElement;
  private pickBtn: HTMLButtonElement;
  private syntaxToggleBtn: HTMLButtonElement;
  private copyBtn: HTMLButtonElement;
  private uploadBtn: HTMLButtonElement;
  private revealBtn: HTMLButtonElement;
  private errorLabel: HTMLElement;
  private editing = false;

  constructor(
    node: PMNode,
    view: EditorView,
    getPos: () => number | undefined,
    getBaseFilePath?: () => string | null
  ) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;
    this.getBaseFilePath = getBaseFilePath;

    this.dom = document.createElement('span');
    this.dom.className = 'pm-image';
    this.dom.contentEditable = 'false';

    this.metaBar = document.createElement('span');
    this.metaBar.className = 'pm-md-meta pm-image-meta';

    const prefix = document.createElement('span');
    prefix.textContent = '![';
    this.altInput = document.createElement('input');
    this.altInput.type = 'text';
    this.altInput.className = 'pm-image-input pm-image-alt';
    this.altInput.placeholder = t('image.altPlaceholder');
    this.altInput.value = String(node.attrs.alt ?? '');

    const mid = document.createElement('span');
    mid.textContent = '](';
    this.srcInput = document.createElement('input');
    this.srcInput.type = 'text';
    this.srcInput.className = 'pm-image-input pm-image-src';
    this.srcInput.placeholder = t('image.srcPlaceholder');
    this.srcInput.value = String(node.attrs.src ?? '');

    const suffix = document.createElement('span');
    suffix.textContent = ')';

    this.pickBtn = document.createElement('button');
    this.pickBtn.type = 'button';
    this.pickBtn.className = 'pm-image-pick-btn';
    this.pickBtn.textContent = t('image.browse');

    this.metaBar.append(prefix, this.altInput, mid, this.srcInput, suffix, this.pickBtn);

    this.actionBar = document.createElement('span');
    this.actionBar.className = 'pm-image-actions';

    for (const z of ['25%', '50%', '75%', '100%']) {
      const zBtn = document.createElement('button');
      zBtn.type = 'button';
      zBtn.className = 'pm-image-action-btn';
      zBtn.textContent = z;
      zBtn.title = t('image.zoomTitle', { zoom: z });
      zBtn.addEventListener('mousedown', (e) => e.preventDefault());
      zBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.applyZoom(z === '100%' ? null : z);
      });
      this.actionBar.appendChild(zBtn);
    }

    this.syntaxToggleBtn = document.createElement('button');
    this.syntaxToggleBtn.type = 'button';
    this.syntaxToggleBtn.className = 'pm-image-action-btn';
    this.syntaxToggleBtn.title = t('image.syntaxToggle');
    this.syncSyntaxBtnLabel();

    this.copyBtn = document.createElement('button');
    this.copyBtn.type = 'button';
    this.copyBtn.className = 'pm-image-action-btn';
    this.copyBtn.textContent = t('image.copyToFolder');
    this.copyBtn.title = t('image.copyToFolderTitle');

    this.uploadBtn = document.createElement('button');
    this.uploadBtn.type = 'button';
    this.uploadBtn.className = 'pm-image-action-btn';
    this.uploadBtn.textContent = t('image.upload');
    this.uploadBtn.title = t('image.uploadTitle');

    this.revealBtn = document.createElement('button');
    this.revealBtn.type = 'button';
    this.revealBtn.className = 'pm-image-action-btn';
    this.revealBtn.textContent = t('image.openFile');
    this.revealBtn.title = t('image.openFileTitle');

    this.actionBar.append(this.syntaxToggleBtn, this.copyBtn, this.uploadBtn, this.revealBtn);

    this.imgWrap = document.createElement('span');
    this.imgWrap.className = 'pm-image-wrap';

    this.imgEl = document.createElement('img');
    this.imgEl.className = 'pm-image-img';
    this.imgEl.referrerPolicy = 'no-referrer';
    this.imgEl.decoding = 'async';
    this.imgEl.alt = String(node.attrs.alt ?? '');
    if (node.attrs.title) this.imgEl.title = String(node.attrs.title);
    this.applyImageSizeStyles(node);

    this.resizeHandle = document.createElement('span');
    this.resizeHandle.className = 'pm-image-resize-handle';
    this.resizeHandle.title = t('image.resizeHandle');

    this.imgWrap.append(this.imgEl, this.resizeHandle);

    this.errorLabel = document.createElement('span');
    this.errorLabel.className = 'pm-image-error-label';
    this.errorLabel.textContent = t('image.loadError');

    this.dom.append(this.metaBar, this.actionBar, this.imgWrap, this.errorLabel);

    this.bindEvents();
    void this.resolveAndLoadImage(String(node.attrs.src ?? ''));
  }

  private syncSyntaxBtnLabel(): void {
    const isHtml = Boolean(this.node.attrs.useHtml || this.node.attrs.width || this.node.attrs.zoom);
    this.syntaxToggleBtn.textContent = isHtml ? '<img>' : '![]()';
  }

  private applyImageSizeStyles(node: PMNode): void {
    this.imgEl.style.zoom = node.attrs.zoom ? String(node.attrs.zoom) : '';
    if (node.attrs.width) {
      const w = String(node.attrs.width);
      this.imgEl.style.width = /^\d+$/.test(w) ? `${w}px` : w;
    } else {
      this.imgEl.style.width = '';
    }
  }

  private applyZoom(zoom: string | null): void {
    const pos = this.getPos();
    if (typeof pos !== 'number' || !this.view.editable) return;
    this.view.dispatch(
      this.view.state.tr.setNodeMarkup(pos, undefined, {
        ...this.node.attrs,
        zoom,
        width: zoom ? null : this.node.attrs.width,
        useHtml: Boolean(zoom || this.node.attrs.width)
      })
    );
  }

  private bindEvents(): void {
    this.imgEl.addEventListener('load', () => {
      this.dom.classList.add('pm-img-loaded');
      this.dom.classList.remove('pm-img-error');
    });

    this.imgEl.addEventListener('error', () => {
      this.dom.classList.add('pm-img-error');
      this.dom.classList.remove('pm-img-loaded');
    });

    this.imgEl.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Read-only mode: no edit bar, resizing or buttons that change the document.
      if (!this.view.editable) return;
      this.enterEdit();
    });

    this.resizeHandle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!this.view.editable) return;
      const startX = e.clientX;
      const startW = this.imgEl.getBoundingClientRect().width || 240;
      let latestW = Math.round(startW);

      const onMove = (mv: MouseEvent) => {
        latestW = Math.max(40, Math.round(startW + (mv.clientX - startX)));
        this.imgEl.style.width = `${latestW}px`;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        const pos = this.getPos();
        if (!this.view.editable) {
          this.applyImageSizeStyles(this.node);
        } else if (typeof pos === 'number') {
          this.view.dispatch(
            this.view.state.tr.setNodeMarkup(pos, undefined, {
              ...this.node.attrs,
              width: String(latestW),
              zoom: null,
              useHtml: true
            })
          );
        }
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    const commit = () => {
      const pos = this.getPos();
      if (typeof pos !== 'number') return;
      if (!this.view.editable) {
        this.altInput.value = String(this.node.attrs.alt ?? '');
        this.srcInput.value = String(this.node.attrs.src ?? '');
        return;
      }
      const alt = this.altInput.value;
      const src = this.srcInput.value.trim();
      if (alt !== this.node.attrs.alt || src !== this.node.attrs.src) {
        this.view.dispatch(
          this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, alt, src })
        );
      }
      void this.resolveAndLoadImage(src);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        commit();
        this.exitEdit(true);
      }
    };

    this.altInput.addEventListener('change', commit);
    this.srcInput.addEventListener('change', commit);
    this.altInput.addEventListener('keydown', onKeyDown);
    this.srcInput.addEventListener('keydown', onKeyDown);

    this.pickBtn.addEventListener('mousedown', (e) => e.preventDefault());
    this.pickBtn.addEventListener('click', async () => {
      if (!this.view.editable) return;
      const picked = await window.editorAPI?.pickImage();
      if (picked) {
        this.srcInput.value = picked;
        commit();
      }
    });

    this.syntaxToggleBtn.addEventListener('mousedown', (e) => e.preventDefault());
    this.syntaxToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const pos = this.getPos();
      if (typeof pos !== 'number' || !this.view.editable) return;
      const nextUseHtml = !Boolean(this.node.attrs.useHtml);
      this.view.dispatch(
        this.view.state.tr.setNodeMarkup(pos, undefined, {
          ...this.node.attrs,
          useHtml: nextUseHtml,
          ...(nextUseHtml ? {} : { width: null, zoom: null })
        })
      );
    });

    this.copyBtn.addEventListener('mousedown', (e) => e.preventDefault());
    this.copyBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const src = String(this.node.attrs.src ?? '');
      if (!src || !window.editorAPI?.copyImageToFolder || !this.view.editable) return;
      const copied = await window.editorAPI.copyImageToFolder({ src });
      if (copied?.src) {
        this.srcInput.value = copied.src;
        commit();
      }
    });

    this.uploadBtn.addEventListener('mousedown', (e) => e.preventDefault());
    this.uploadBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const src = String(this.node.attrs.src ?? '');
      if (!src || !window.editorAPI?.uploadImage || !this.view.editable) return;
      const res = await window.editorAPI.uploadImage({ src });
      if (res?.url) {
        this.srcInput.value = res.url;
        commit();
      } else if (res?.error) {
        window.alert(res.error);
      }
    });

    this.revealBtn.addEventListener('mousedown', (e) => e.preventDefault());
    this.revealBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const src = String(this.node.attrs.src ?? '');
      if (src) void window.editorAPI?.revealImage(src);
    });
  }

  private getRootUrlFromDoc(): string | null {
    const first = this.view.state.doc.firstChild;
    if (first?.type.name === 'front_matter') {
      const yaml = String(first.attrs.yaml ?? '');
      const m = /^(?:[\w]+-)?root-url\s*:\s*(.+)$/m.exec(yaml);
      if (m) return m[1].trim().replace(/^["']|["']$/g, '');
    }
    return null;
  }

  private async resolveAndLoadImage(rawSrc: string): Promise<void> {
    if (!rawSrc) {
      this.imgEl.removeAttribute('src');
      this.dom.classList.add('pm-img-error');
      this.dom.classList.remove('pm-img-loaded');
      return;
    }

    let resolved = rawSrc;
    if (window.editorAPI?.resolveImageSrc && !/^(https?:|data:|blob:|mdlocal:)/i.test(rawSrc)) {
      try {
        resolved = await window.editorAPI.resolveImageSrc(
          rawSrc,
          this.getRootUrlFromDoc(),
          this.getBaseFilePath?.() ?? null
        );
      } catch {
        resolved = rawSrc;
      }
    }
    this.imgEl.src = resolved;
  }

  private enterEdit(): void {
    this.editing = true;
    this.dom.classList.add('pm-md-expand');
    this.srcInput.focus();
  }

  private exitEdit(refocusEditor: boolean): void {
    this.editing = false;
    this.dom.classList.remove('pm-md-expand');
    if (refocusEditor) {
      const pos = this.getPos();
      if (typeof pos === 'number') {
        const afterPos = Math.min(pos + this.node.nodeSize, this.view.state.doc.content.size);
        this.view.dispatch(
          this.view.state.tr.setSelection(TextSelection.near(this.view.state.doc.resolve(afterPos)))
        );
      }
      this.view.focus();
    }
  }

  selectNode(): void {
    this.dom.classList.add('ProseMirror-selectednode', 'pm-md-expand');
  }

  deselectNode(): void {
    this.dom.classList.remove('ProseMirror-selectednode', 'pm-md-expand');
    this.editing = false;
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    const prevSrc = this.node.attrs.src;
    this.node = node;
    const alt = String(node.attrs.alt ?? '');
    const src = String(node.attrs.src ?? '');
    if (this.altInput.value !== alt) this.altInput.value = alt;
    if (this.srcInput.value !== src) this.srcInput.value = src;
    this.imgEl.alt = alt;
    this.applyImageSizeStyles(node);
    this.syncSyntaxBtnLabel();
    if (prevSrc !== src) {
      void this.resolveAndLoadImage(src);
    }
    return true;
  }

  stopEvent(event: Event): boolean {
    return (
      this.metaBar.contains(event.target as Node) ||
      this.actionBar.contains(event.target as Node) ||
      event.target === this.resizeHandle
    );
  }

  ignoreMutation(): boolean {
    return true;
  }
}
