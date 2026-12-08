/**
 * @fileoverview Live Table of Contents (`[toc]`) NodeView extracting document headings
 * and providing smooth-scroll jump links.
 */

import { t } from '../../../shared/i18n';
import { DocNode as PMNode, EditorView, NodeView, TextSelection } from '../../../core/editor';

export interface HeadingItem {
  level: number;
  text: string;
  pos: number;
}

export function extractHeadings(doc: PMNode): HeadingItem[] {
  const headings: HeadingItem[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      headings.push({
        level: Number(node.attrs.level) || 1,
        text: node.textContent.trim() || t('toc.untitled'),
        pos
      });
      return false;
    }
    return true;
  });
  return headings;
}

export class TocView implements NodeView {
  dom: HTMLElement;
  private listEl: HTMLElement;
  private view: EditorView;

  constructor(_node: PMNode, view: EditorView) {
    this.view = view;
    this.dom = document.createElement('div');
    this.dom.className = 'pm-block pm-toc-box';
    this.dom.setAttribute('data-toc', 'true');
    this.dom.contentEditable = 'false';

    const header = document.createElement('div');
    header.className = 'pm-toc-header';
    header.innerHTML = '<span class="pm-toc-title"></span><span class="pm-md-meta">[toc]</span>';
    header.querySelector('.pm-toc-title')!.textContent = t('toc.title');

    this.listEl = document.createElement('ul');
    this.listEl.className = 'pm-toc-list';

    this.dom.append(header, this.listEl);
    this.refresh();
  }

  refresh(): void {
    const headings = extractHeadings(this.view.state.doc);
    this.listEl.innerHTML = '';

    if (headings.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'pm-toc-empty';
      empty.textContent = t('toc.empty');
      this.listEl.appendChild(empty);
      return;
    }

    const minLevel = Math.min(...headings.map((h) => h.level));
    for (const h of headings) {
      const li = document.createElement('li');
      li.className = 'pm-toc-item';
      li.setAttribute('data-toc-level', String(h.level - minLevel + 1));
      li.style.paddingLeft = `${(h.level - minLevel) * 16}px`;

      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'pm-toc-link';
      link.textContent = h.text;
      link.addEventListener('mousedown', (e) => e.preventDefault());
      link.addEventListener('click', () => {
        const targetPos = Math.min(h.pos + 1, this.view.state.doc.content.size);
        this.view.dispatch(
          this.view.state.tr.setSelection(TextSelection.near(this.view.state.doc.resolve(targetPos))).scrollIntoView()
        );
        const domNode = this.view.nodeDOM(h.pos);
        if (domNode instanceof HTMLElement && typeof domNode.scrollIntoView === 'function') {
          domNode.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        this.view.focus();
      });

      li.appendChild(link);
      this.listEl.appendChild(li);
    }
  }

  update(node: PMNode): boolean {
    if (node.type.name !== 'toc') return false;
    this.refresh();
    return true;
  }

  stopEvent(event: Event): boolean {
    return this.dom.contains(event.target as Node);
  }

  ignoreMutation(): boolean {
    return true;
  }
}
