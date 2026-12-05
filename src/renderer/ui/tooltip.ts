/**
 * @fileoverview Custom tooltip replacing native `title` bubbles in the app chrome. Elements opt
 * in with `data-tip` (+ optional `data-tip-shortcut`); `title` attributes inside the chrome
 * (toolbar, tabs, sidebar, status bar, menus) are converted lazily on hover so code that keeps
 * setting `.title` still works. Shows after a short delay and hides on press / leave / scroll.
 */

const CHROME_SELECTOR = '.app-toolbar, .app-footer, #app-sidebar, #tab-list, .ctx-menu, .sb-popover, .md-searchpanel';
const SHOW_DELAY_MS = 550;

let tipEl: HTMLElement | null = null;
let showTimer: number | null = null;
let currentTarget: HTMLElement | null = null;

function ensureTipEl(): HTMLElement {
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'ui-tooltip';
    tipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(tipEl);
  }
  return tipEl;
}

function hide(): void {
  if (showTimer !== null) window.clearTimeout(showTimer);
  showTimer = null;
  currentTarget = null;
  tipEl?.classList.remove('is-visible');
}

/** Moves a native `title` to `data-tip` so the browser bubble never appears. */
function adoptTitle(el: HTMLElement): void {
  const title = el.getAttribute('title');
  if (title === null) return;
  el.removeAttribute('title');
  if (!title) return;
  // "라벨 (Ctrl+X)" → label + shortcut chip
  const m = /^(.*?)\s*\(((?:Ctrl|Alt|Shift|F\d|Cmd)[^()]*)\)\s*$/.exec(title);
  if (m) {
    el.dataset.tip = m[1];
    el.dataset.tipShortcut = m[2];
  } else {
    el.dataset.tip = title;
    delete el.dataset.tipShortcut;
  }
  // The title was the only name of an icon-only control: keep it for screen readers.
  if (!el.hasAttribute('aria-label') && !el.textContent?.trim()) {
    el.setAttribute('aria-label', el.dataset.tip);
  }
}

function show(el: HTMLElement): void {
  const text = el.dataset.tip;
  if (!text || !el.isConnected) return;
  const tip = ensureTipEl();
  tip.textContent = text;
  if (el.dataset.tipShortcut) {
    const kbd = document.createElement('span');
    kbd.className = 'ui-tooltip-kbd';
    kbd.textContent = el.dataset.tipShortcut;
    tip.appendChild(kbd);
  }
  tip.style.left = '0px';
  tip.style.top = '0px';
  tip.classList.add('is-measuring');
  const r = el.getBoundingClientRect();
  const t = tip.getBoundingClientRect();
  let top = r.bottom + 6;
  if (top + t.height > window.innerHeight - 4) top = r.top - t.height - 6;
  let left = r.left + r.width / 2 - t.width / 2;
  left = Math.max(4, Math.min(left, window.innerWidth - t.width - 4));
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(Math.max(4, top))}px`;
  tip.classList.remove('is-measuring');
  tip.classList.add('is-visible');
}

/** Installs the delegated tooltip handlers once per document. */
export function installTooltips(): void {
  document.addEventListener('mouseover', (e) => {
    const target = e.target as Element | null;
    if (!target?.closest) return;
    let el = target.closest<HTMLElement>('[data-tip], [title]');
    if (el && el.hasAttribute('title')) {
      if (!el.closest(CHROME_SELECTOR)) return;
      adoptTitle(el);
    }
    if (el && !el.dataset.tip) el = null;
    if (el === currentTarget) return;
    hide();
    if (!el) return;
    currentTarget = el;
    showTimer = window.setTimeout(() => {
      if (currentTarget === el) show(el);
    }, SHOW_DELAY_MS);
  });
  document.addEventListener('mouseout', (e) => {
    if (!currentTarget) return;
    const to = e.relatedTarget as Node | null;
    if (to && currentTarget.contains(to)) return;
    hide();
  });
  document.addEventListener('mousedown', hide, true);
  document.addEventListener('wheel', hide, { capture: true, passive: true });
  window.addEventListener('blur', hide);
}
