/**
 * @fileoverview MathJax 4 loader and SVG cache manager supporting Electron renderer,
 * Node/Vitest headless rendering, optional automatic AMS equation numbering (`tags: 'ams'`),
 * and lightweight `\xymatrix` commutative diagram rendering.
 */

import { BoundedMap } from '../../../shared/boundedMap';
import { t } from '../../../shared/i18n';

export interface MathJaxGlobal {
  tex2svg?: (tex: string, options?: { display?: boolean }) => HTMLElement;
  tex2svgPromise?: (tex: string, options?: { display?: boolean }) => Promise<HTMLElement>;
  texReset?: (start?: number) => void;
  startup?: {
    typeset?: boolean;
    promise?: Promise<void>;
    ready?: () => void;
    defaultReady?: () => void;
    adaptor?: {
      outerHTML?: (node: unknown) => string;
    };
  };
  tex?: Record<string, unknown>;
  svg?: Record<string, unknown>;
  options?: Record<string, unknown>;
  loader?: Record<string, unknown>;
  config?: { tex?: Record<string, unknown> };
}

type StartupWithComponents = NonNullable<MathJaxGlobal['startup']> & { getComponents?: () => void };

// Keyed by the TeX source: without a limit every keystroke in a formula adds an SVG
const svgCache = new BoundedMap<string, string>(2000);
let initPromise: Promise<void> | null = null;
let autoNumberingEnabled = false;

function cacheKey(tex: string, display: boolean): string {
  return `${autoNumberingEnabled ? 'N' : 'U'}:${display ? 'D' : 'I'}:${tex}`;
}

export function isMathAutoNumberingEnabled(): boolean {
  return autoNumberingEnabled;
}

export function setMathAutoNumbering(enabled: boolean): void {
  if (autoNumberingEnabled === enabled) return;
  autoNumberingEnabled = enabled;
  svgCache.clear();
  const g = globalThis as unknown as { MathJax?: MathJaxGlobal };
  if (g.MathJax?.tex) {
    g.MathJax.tex.tags = enabled ? 'ams' : 'none';
  }
  // After startup, MathJax reads options from `MathJax.config`; changing `tags` requires
  // rebuilding the input/output jax, otherwise the toggle silently has no effect.
  if (g.MathJax?.config?.tex) {
    g.MathJax.config.tex.tags = enabled ? 'ams' : 'none';
    try {
      (g.MathJax.startup as StartupWithComponents | undefined)?.getComponents?.();
    } catch {
      // Ignore: falls back to next full reload
    }
  }
  g.MathJax?.texReset?.(0);
}

export function resetMathNumbers(): void {
  const g = globalThis as unknown as { MathJax?: MathJaxGlobal };
  g.MathJax?.texReset?.(0);
}

function mathCacheKey(tex: string, display: boolean, startNumber = 0): string {
  return autoNumberingEnabled && display ? `${cacheKey(tex, display)}#${startNumber}` : cacheKey(tex, display);
}

export function getCachedMathSvg(tex: string, display: boolean, startNumber = 0): string | undefined {
  return svgCache.get(mathCacheKey(tex, display, startNumber));
}

export function clearMathCache(): void {
  svgCache.clear();
}

/**
 * Lightweight `\xymatrix{ ... }` commutative-diagram renderer for XyJax compatibility.
 * Supports grid cells separated by `&` and `\\` with `\ar[dir]` arrows and `^label` / `_label`.
 */
function tryRenderXyMatrixSvg(tex: string): string | null {
  const m = /^\s*\\xymatrix\s*\{([\s\S]*)\}\s*$/.exec(tex.trim());
  if (!m) return null;

  const rawRows = m[1]
    .split('\\\\')
    .map((r) => r.trim())
    .filter(Boolean);
  if (rawRows.length === 0) return null;

  interface Cell {
    label: string;
    arrows: Array<{ dr: number; dc: number; sup?: string; sub?: string; dashed?: boolean }>;
  }

  const grid: Cell[][] = rawRows.map((rowStr) =>
    rowStr.split('&').map((cellStr) => {
      const arrows: Cell['arrows'] = [];
      const cleaned = cellStr.replace(
        /\\ar(?:@\{([^}]*)\})?\[([rlud]+)\](?:\^\{?([^_\s\\]+)\}?)?(?:_\{?([^\s\\^]+)\}?)?/g,
        (_all, style, dirs, sup, sub) => {
          let dr = 0;
          let dc = 0;
          for (const ch of String(dirs)) {
            if (ch === 'r') dc++;
            else if (ch === 'l') dc--;
            else if (ch === 'd') dr++;
            else if (ch === 'u') dr--;
          }
          arrows.push({
            dr,
            dc,
            sup: sup ? String(sup) : undefined,
            sub: sub ? String(sub) : undefined,
            dashed: Boolean(style && String(style).includes('--'))
          });
          return '';
        }
      );
      return { label: cleaned.trim(), arrows };
    })
  );

  const rowCount = grid.length;
  const colCount = Math.max(...grid.map((r) => r.length));
  const cellW = 120;
  const cellH = 84;
  const padX = 48;
  const padY = 36;
  const width = Math.max(180, (colCount - 1) * cellW + padX * 2);
  const height = Math.max(90, (rowCount - 1) * cellH + padY * 2);

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" class="pm-xymatrix-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<defs><marker id="xy-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto"><path d="M 0 1 L 10 5 L 0 9 z" fill="currentColor"/></marker></defs>`
  ];

  const cx = (c: number) => padX + c * cellW;
  const cy = (r: number) => padY + r * cellH;

  for (let r = 0; r < rowCount; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      const cell = grid[r][c];
      const x1 = cx(c);
      const y1 = cy(r);
      parts.push(
        `<text x="${x1}" y="${y1 + 5}" text-anchor="middle" font-family="serif" font-style="italic" font-size="16" fill="currentColor">${escapeHtml(cell.label)}</text>`
      );

      for (const ar of cell.arrows) {
        const tr = r + ar.dr;
        const tc = c + ar.dc;
        const x2 = cx(tc);
        const y2 = cy(tr);
        const dx = x2 - x1;
        const dy = y2 - y1;
        const dist = Math.hypot(dx, dy) || 1;
        const shrink = 18;
        const sx = x1 + (dx / dist) * shrink;
        const sy = y1 + (dy / dist) * shrink;
        const ex = x2 - (dx / dist) * shrink;
        const ey = y2 - (dy / dist) * shrink;

        parts.push(
          `<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="currentColor" stroke-width="1.35"${ar.dashed ? ' stroke-dasharray="4 3"' : ''} marker-end="url(#xy-arrow)"/>`
        );
        const mx = (sx + ex) / 2;
        const my = (sy + ey) / 2;
        if (ar.sup) {
          parts.push(
            `<text x="${mx}" y="${my - 7}" text-anchor="middle" font-family="serif" font-style="italic" font-size="12" fill="currentColor">${escapeHtml(ar.sup)}</text>`
          );
        }
        if (ar.sub) {
          parts.push(
            `<text x="${mx + (ar.dc === 0 ? 12 : 0)}" y="${my + (ar.dc === 0 ? 4 : 15)}" text-anchor="middle" font-family="serif" font-style="italic" font-size="12" fill="currentColor">${escapeHtml(ar.sub)}</text>`
          );
        }
      }
    }
  }

  parts.push('</svg>');
  return parts.join('');
}

/**
 * MathJax's SVG output relies on its own stylesheet for table rules (`\hline`, `array{c|c}`),
 * fraction bars in some fonts, `\boxed`, `\enclose` etc.: those `<line>`/`<rect>` elements are
 * emitted with the root `stroke-width="0"` and only get a width from CSS. Since we call
 * `tex2svg` directly (no page typeset), the sheet is never added automatically.
 */
function injectSvgStylesheet(mj: MathJaxGlobal | undefined): void {
  if (typeof document === 'undefined' || document.getElementById('mjx-svg-styles')) return;
  const sheetFn = (mj as unknown as { svgStylesheet?: () => HTMLElement | unknown })?.svgStylesheet;
  if (typeof sheetFn !== 'function') return;
  try {
    const sheet = sheetFn.call(mj);
    const style = document.createElement('style');
    style.id = 'mjx-svg-styles';
    if (sheet instanceof HTMLElement) {
      style.textContent = sheet.textContent ?? '';
    } else {
      const adaptor = mj?.startup?.adaptor as { textContent?: (n: unknown) => string } | undefined;
      style.textContent = adaptor?.textContent?.(sheet) ?? '';
    }
    if (style.textContent) document.head.appendChild(style);
  } catch {
    // Older MathJax builds: lines fall back to the inline rules in markers.css
  }
}

export async function ensureMathJax(): Promise<MathJaxGlobal | null> {
  const g = globalThis as unknown as { MathJax?: MathJaxGlobal };
  if (g.MathJax?.tex2svg || g.MathJax?.tex2svgPromise) {
    if (g.MathJax.startup?.promise) {
      await g.MathJax.startup.promise;
    }
    return g.MathJax;
  }

  if (!initPromise) {
    initPromise = (async () => {
      // In Node / Vitest environments, use mathjax node entrypoint
      const isNodeRuntime =
        typeof process !== 'undefined' &&
        Boolean(process.versions?.node) &&
        !(typeof window !== 'undefined' && (window as unknown as { editorAPI?: unknown }).editorAPI);

      if (isNodeRuntime && typeof document !== 'undefined' && !document.querySelector('script[data-mathjax-loader]')) {
        try {
          const { createRequire } = await import(/* @vite-ignore */ 'module');
          const { pathToFileURL } = await import(/* @vite-ignore */ 'url');
          const nodeRequire = createRequire(import.meta.url);
          const gAny = g as unknown as Record<string, unknown>;
          if (!gAny.MathJax) {
            gAny.MathJax = {
              loader: {
                require: (file: string) => {
                  if (/^[a-zA-Z]:[\\/]/.test(file)) {
                    return import(/* @vite-ignore */ pathToFileURL(file).href);
                  }
                  try {
                    return nodeRequire(file);
                  } catch {
                    return import(/* @vite-ignore */ file);
                  }
                }
              }
            };
          }
          const mathjaxPkg = 'mathjax';
          const mjMod = await import(/* @vite-ignore */ mathjaxPkg);
          const mj = await mjMod.init({
            loader: {
              load: ['input/tex', 'output/svg']
            },
            tex: {
              tags: autoNumberingEnabled ? 'ams' : 'none',
              useLabelIds: true
            },
            startup: { document: '<html></html>', typeset: false },
            svg: { fontCache: 'none' }
          });
          g.MathJax = mj as unknown as MathJaxGlobal;
          return;
        } catch {
          // Fallback to browser loader below
        }
      }

      if (typeof document !== 'undefined') {
        // Full MathJax + NewCM font are served locally from `vendor/` (see electron.vite.config.ts),
        // so TeX extensions and dynamic glyph ranges load offline from the app bundle.
        const vendorBase = new URL('vendor/', document.baseURI).href;
        g.MathJax = {
          loader: {
            paths: {
              mathjax: `${vendorBase}mathjax`,
              fonts: `${vendorBase}@mathjax`
            }
          },
          startup: { typeset: false },
          options: {
            enableMenu: false,
            enableExplorer: false,
            enableEnrichment: false,
            enableSpeech: false,
            enableBraille: false
          },
          tex: {
            inlineMath: [['$', '$']],
            displayMath: [['$$', '$$']],
            processEscapes: true,
            tags: autoNumberingEnabled ? 'ams' : 'none',
            useLabelIds: true
          },
          svg: {
            fontCache: 'none',
            scale: 1,
            minScale: 80
          }
        };

        const scriptUrl = `${vendorBase}mathjax/tex-svg.js`;
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement('script');
          script.src = scriptUrl;
          script.async = true;
          script.setAttribute('data-mathjax-loader', 'true');
          script.onload = () => resolve();
          script.onerror = () => reject(new Error('Failed to load MathJax tex-svg.js'));
          document.head.appendChild(script);
        });

        if (g.MathJax?.startup?.promise) {
          await g.MathJax.startup.promise;
        }
        injectSvgStylesheet(g.MathJax);
      }
    })();
  }

  try {
    await initPromise;
  } catch {
    return null;
  }
  return g.MathJax ?? null;
}

/**
 * MathJax keeps a single global equation counter, so concurrent async conversions would
 * interleave `\tag` numbers. All conversions run through this queue, and with auto-numbering
 * each display equation starts from its document-order index (`startNumber`).
 */
let renderQueue: Promise<unknown> = Promise.resolve();

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = renderQueue.then(job, job);
  renderQueue = next.catch(() => undefined);
  return next;
}

/** Counts auto-numbered equations a display block contributes (used for document-order numbering). */
export function countNumberedEquations(tex: string): number {
  const clean = tex.trim();
  if (!clean) return 0;
  const env = /\\begin\{(align|gather|multline|flalign|alignat|eqnarray|equation)(\*?)\}/.exec(clean);
  if (env) {
    if (env[2] === '*') return 0;
    if (env[1] === 'equation' || env[1] === 'multline') return /\\(notag|nonumber)\b/.test(clean) ? 0 : 1;
    const rows = clean.split(/\\\\/).length;
    const suppressed = (clean.match(/\\(notag|nonumber)\b/g) ?? []).length;
    return Math.max(0, rows - suppressed);
  }
  if (/\\(notag|nonumber)\b/.test(clean) || /\\tag\*?\{/.test(clean)) return 0;
  return 1;
}

/** Converts TeX to MathML using MathJax's TeX input jax (수식 도구 → MathML로 복사). */
export async function texToMathML(tex: string, display: boolean): Promise<string | null> {
  const mj = (await ensureMathJax()) as
    | (MathJaxGlobal & {
        tex2mml?: (t: string, o?: { display?: boolean }) => string;
        tex2mmlPromise?: (t: string, o?: { display?: boolean }) => Promise<string>;
      })
    | null;
  if (!mj) return null;
  try {
    return await enqueue(async () => {
      if (mj.tex2mmlPromise) return mj.tex2mmlPromise(tex, { display });
      if (mj.tex2mml) return mj.tex2mml(tex, { display });
      return null;
    });
  } catch {
    return null;
  }
}

export async function renderMathToSvgHtml(
  tex: string,
  display: boolean,
  opts?: { startNumber?: number }
): Promise<{ html: string; error?: string }> {
  const clean = tex.replace(/\u200B+/g, '').trim();
  if (!clean) {
    return { html: `<span class="pm-math-empty">&lt;${t('math.empty')}&gt;</span>` };
  }

  const numbered = autoNumberingEnabled && display;
  const startNumber = numbered ? Math.max(0, opts?.startNumber ?? 0) : 0;
  const key = mathCacheKey(clean, display, startNumber);
  const cached = svgCache.get(key);
  if (cached) return { html: cached };

  // Support XyJax \xymatrix{...} commutative diagrams directly
  const xySvg = tryRenderXyMatrixSvg(clean);
  if (xySvg) {
    svgCache.set(key, xySvg);
    return { html: xySvg };
  }

  const mj = await ensureMathJax();
  if (!mj) {
    return { html: `<code>${escapeHtml(clean)}</code>`, error: 'MathJax unavailable' };
  }

  try {
    const container = await enqueue(async () => {
      if (numbered) mj.texReset?.(startNumber);
      if (mj.tex2svgPromise) return mj.tex2svgPromise(clean, { display });
      if (mj.tex2svg) return mj.tex2svg(clean, { display });
      return undefined;
    });
    if (!container) {
      return { html: `<code>${escapeHtml(clean)}</code>`, error: 'MathJax tex2svg missing' };
    }
    const html =
      container.outerHTML ??
      mj.startup?.adaptor?.outerHTML?.(container) ??
      container.innerHTML ??
      `<code>${escapeHtml(clean)}</code>`;
    svgCache.set(key, html);
    return { html };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      html: `<span class="pm-math-error">${escapeHtml(message)}</span>`,
      error: message
    };
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
