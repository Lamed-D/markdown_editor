/**
 * @fileoverview Finds the rendered SVG of a diagram or math expression under a DOM target and turns
 * it into a standalone SVG document (namespaces, pixel size, resolved `currentColor`) suitable for
 * "copy as image" and "save as" (rasterized to PNG by the main process).
 */

import type { GraphicExport } from '../../preload/index';

export type GraphicKind = 'diagram' | 'math';

const HOSTS: { selector: string; kind: GraphicKind }[] = [
  { selector: '.pm-diagram-preview', kind: 'diagram' },
  { selector: '.pm-math-block', kind: 'math' },
  { selector: '.pm-inline-math', kind: 'math' }
];

/** The diagram / math SVG element under `target`, if any (ignores empty previews). */
export function findGraphic(target: Element | null): { kind: GraphicKind; svg: SVGSVGElement } | null {
  if (!target) return null;
  for (const { selector, kind } of HOSTS) {
    const host = target.closest(selector);
    const svg = host?.querySelector('svg');
    if (svg && svg.getBoundingClientRect().width > 0) return { kind, svg };
  }
  return null;
}

function resolvedBackground(el: Element): string {
  let cur: Element | null = el;
  while (cur) {
    const bg = getComputedStyle(cur).backgroundColor;
    if (bg && bg !== 'transparent' && !/rgba\(\s*0,\s*0,\s*0,\s*0\s*\)/.test(bg)) return bg;
    cur = cur.parentElement;
  }
  return '#ffffff';
}

/** Serializes `svg` into a self-contained SVG string with explicit size and colours. */
export function toStandaloneSvg(svg: SVGSVGElement): GraphicExport {
  const rect = svg.getBoundingClientRect();
  const color = getComputedStyle(svg).color || '#000000';
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  const width = Math.round(rect.width * 100) / 100;
  const height = Math.round(rect.height * 100) / 100;
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.style.removeProperty('max-width');
  clone.style.color = color;
  const text = new XMLSerializer().serializeToString(clone).replace(/currentColor/g, color);
  return { svg: text, width, height, background: resolvedBackground(svg) };
}
