/**
 * @fileoverview Live outline in the sidebar and the floating outline popover.
 */
import { t } from '../../shared/i18n';
import type { AppContext, OutlineApi } from './context';

export function createOutline(ctx: AppContext): OutlineApi {
  const { outlineListEl } = ctx.els;
  const renderOutline = () => {
    if (!outlineListEl) return;
    const headings = ctx.editor.getHeadings();
    const curPos = ctx.editor.view.state.selection.from;
    outlineListEl.innerHTML = '';

    if (headings.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.textContent = t('sidebar.noHeadings');
      outlineListEl.appendChild(empty);
      return;
    }

    let activePos = -1;
    for (const h of headings) {
      if (h.pos <= curPos) activePos = h.pos;
    }

    const minLevel = Math.min(...headings.map((h) => h.level));
    for (const h of headings) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `outline-item ${h.pos === activePos ? 'is-active' : ''}`;
      btn.dataset.pos = String(h.pos);
      btn.style.paddingLeft = `${10 + (h.level - minLevel) * 14}px`;
      btn.textContent = h.text;
      btn.title = h.text;
      btn.addEventListener('click', () => {
        if (ctx.isSourceMode) ctx.source.toggleSourceMode();
        ctx.editor.scrollToPos(h.pos);
      });
      outlineListEl.appendChild(btn);
    }
  };

  // ---- Outline popover (보기 → 개요 팝오버 토글): floating heading list over the editor ----
  let outlinePopover: HTMLElement | null = null;
  const renderOutlinePopover = () => {
    if (!outlinePopover) return;
    const list = outlinePopover.querySelector('.outline-pop-list');
    if (!list) return;
    list.innerHTML = '';
    const headings = ctx.editor.getHeadings();
    if (headings.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.textContent = t('sidebar.noHeadings');
      list.appendChild(empty);
      return;
    }
    const minLevel = Math.min(...headings.map((h) => h.level));
    const cur = ctx.editor.view.state.selection.from;
    let activePos = -1;
    for (const h of headings) if (h.pos <= cur) activePos = h.pos;
    for (const h of headings) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `outline-item${h.pos === activePos ? ' is-active' : ''}`;
      btn.style.paddingLeft = `${10 + (h.level - minLevel) * 14}px`;
      btn.textContent = h.text;
      btn.title = h.text;
      btn.addEventListener('click', () => {
        if (ctx.isSourceMode) ctx.source.toggleSourceMode();
        ctx.editor.scrollToPos(h.pos);
      });
      list.appendChild(btn);
    }
  };
  const closeOutlinePopover = () => {
    outlinePopover?.remove();
    outlinePopover = null;
  };
  const toggleOutlinePopover = () => {
    if (outlinePopover) {
      closeOutlinePopover();
      return;
    }
    outlinePopover = document.createElement('div');
    outlinePopover.className = 'outline-popover';
    const head = document.createElement('div');
    head.className = 'outline-pop-head';
    head.textContent = t('sidebar.outline');
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'sb-pop-close';
    close.textContent = '✕';
    close.title = t('common.closeEsc');
    close.addEventListener('click', closeOutlinePopover);
    head.appendChild(close);
    const list = document.createElement('div');
    list.className = 'outline-pop-list';
    outlinePopover.append(head, list);
    (document.querySelector('.editor-pane') ?? document.body).appendChild(outlinePopover);
    renderOutlinePopover();
  };

  const installPopoverListeners = () => {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && outlinePopover) closeOutlinePopover();
    });
    const outlineRefreshTimer = { id: 0 };
    ctx.editor.view.dom.addEventListener('keyup', () => {
      if (!outlinePopover) return;
      window.clearTimeout(outlineRefreshTimer.id);
      outlineRefreshTimer.id = window.setTimeout(renderOutlinePopover, 250);
    });
    ctx.editor.view.dom.addEventListener('mouseup', () => {
      if (outlinePopover) renderOutlinePopover();
    });
  };

  return { renderOutline, toggleOutlinePopover, installPopoverListeners };
}
