/**
 * @fileoverview YAML Front Matter (`--- ... ---`) NodeView supporting collapsed preview
 * and click-to-edit expansion. With `cover: true` it also draws the title page, which only the
 * study document style shows (CSS) and the export lifts out of the front matter box.
 */

import { frontMatterCover } from '../../../shared/docStyle';
import { t } from '../../../shared/i18n';
import { DocNode as PMNode, EditorView, NodeView, TextSelection } from '../../../core/editor';

export class FrontMatterView implements NodeView {
  dom: HTMLElement;
  private node: PMNode;
  private view: EditorView;
  private getPos: () => number | undefined;
  private textarea: HTMLTextAreaElement;
  private previewEl: HTMLElement;
  private coverEl: HTMLElement;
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
    this.coverEl = document.createElement('div');
    this.coverEl.className = 'pm-cover';
    this.renderPreview();

    this.dom.append(this.coverEl, header, this.previewEl, this.textarea, footer);
    this.bindEvents();
  }

  private syncRows(): void {
    this.textarea.rows = Math.max(2, this.textarea.value.split('\n').length);
  }

  private renderPreview(): void {
    const raw = String(this.node.attrs.yaml ?? '').trim();
    this.previewEl.textContent = raw || t('frontMatter.empty');
    renderCover(this.coverEl, raw);
  }

  private bindEvents(): void {
    this.dom.addEventListener('mousedown', (e) => {
      if (e.target === this.textarea) return;
      e.preventDefault();
      e.stopPropagation();
      if (!this.view.editable) return;
      this.enterEdit(this.previewOffsetAt(e));
    });

    let composing = false;
    this.textarea.addEventListener('compositionstart', () => {
      composing = true;
    });
    this.textarea.addEventListener('compositionend', () => {
      composing = false;
      this.commit();
    });
    this.textarea.addEventListener('input', (e) => {
      this.syncRows();
      // A document update re-renders (moves) this node view; doing that mid-composition would
      // break Korean / CJK input, so the text is committed once the composition ends.
      if (composing || (e as InputEvent).isComposing) return;
      this.commit();
    });

    this.textarea.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
        e.preventDefault();
        this.exitEdit(true);
      }
    });

    this.textarea.addEventListener('blur', () => {
      if (!this.editing) return;
      // A re-render after each keystroke moves this node view, which blurs the textarea for a
      // moment (the editor re-focuses it right away). Only leave edit mode when focus really
      // went elsewhere.
      window.setTimeout(() => {
        if (this.editing && document.activeElement !== this.textarea) this.exitEdit(false);
      }, 0);
    });
  }

  /** Writes the textarea text into the document (no-op when unchanged). */
  private commit(): void {
    const pos = this.getPos();
    const yaml = this.textarea.value;
    if (typeof pos !== 'number' || yaml === String(this.node.attrs.yaml ?? '')) return;
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, yaml }));
  }

  /** Offset in the YAML text under a click on the collapsed preview (null if not on its text). */
  private previewOffsetAt(e: MouseEvent): number | null {
    if (!this.previewEl.contains(e.target as Node)) return null;
    const raw = String(this.node.attrs.yaml ?? '');
    if (!raw.trim()) return null;
    const doc = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    let offset: number | null = null;
    if (typeof doc.caretRangeFromPoint === 'function') {
      const r = doc.caretRangeFromPoint(e.clientX, e.clientY);
      if (r && this.previewEl.contains(r.startContainer)) offset = r.startOffset;
    } else if (typeof doc.caretPositionFromPoint === 'function') {
      const p = doc.caretPositionFromPoint(e.clientX, e.clientY);
      if (p && this.previewEl.contains(p.offsetNode)) offset = p.offset;
    }
    if (offset === null) return null;
    // The preview shows the trimmed text
    const lead = raw.length - raw.trimStart().length;
    return Math.min(raw.length, lead + offset);
  }

  private enterEdit(caret: number | null = null): void {
    const wasEditing = this.editing;
    this.editing = true;
    this.dom.classList.add('pm-md-focus', 'pm-md-expand');
    if (!wasEditing) {
      this.textarea.value = String(this.node.attrs.yaml ?? '');
      this.syncRows();
    }
    this.textarea.focus({ preventScroll: true });
    if (caret !== null) this.textarea.setSelectionRange(caret, caret);
  }

  private exitEdit(refocus: boolean): void {
    if (!this.editing) return;
    this.commit();
    this.editing = false;
    this.dom.classList.remove('pm-md-focus', 'pm-md-expand');
    this.renderPreview();
    if (refocus) {
      const pos = this.getPos();
      if (typeof pos === 'number') {
        const nextPos = Math.min(pos + this.node.nodeSize, this.view.state.doc.content.size);
        this.view.dispatch(this.view.state.tr.setSelection(TextSelection.near(this.view.state.doc.resolve(nextPos))));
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
    // While editing, the textarea is the source of truth (it may hold an uncommitted IME
    // composition); re-renders must not reset it.
    if (!this.editing && this.textarea.value !== yaml) {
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

/**
 * Fills `el` with the title page of a front matter that has `cover: true` (eyebrow line, title,
 * subtitle), or empties it. Text only: the values are never parsed as HTML.
 */
export function renderCover(el: HTMLElement, yaml: string): void {
  const cover = frontMatterCover(`---
${yaml}
---
`);
  el.replaceChildren();
  el.hidden = !cover;
  if (!cover) return;
  const part = (cls: string, text: string) => {
    const div = document.createElement('div');
    div.className = cls;
    div.textContent = text;
    return div;
  };
  if (cover.eyebrow) el.append(part('pm-cover-eyebrow', cover.eyebrow));
  const title = part('pm-cover-title', '');
  // `title: 케라스 딥러닝 | 완독 가이드` → two lines, each with its own highlighter band.
  for (const line of cover.title.split(/\s*\|\s*/)) {
    const span = document.createElement('span');
    span.textContent = line;
    title.append(span);
  }
  el.append(title);
  if (cover.subtitle) el.append(part('pm-cover-subtitle', cover.subtitle));
}
