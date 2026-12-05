/**
 * @fileoverview Aligns paragraphs that hold only images.
 *
 * Markdown has no alignment syntax, so an image's `align` attribute ('left' | 'center' | 'right',
 * written as `<img align="…">`) is shown by aligning the paragraph that contains only images.
 * - No `align` → centered (the default). Images inside running text stay inline.
 * - Several images: centered side by side like a small gallery. Two on one line take up to half
 *   the width each, three or more up to a third (wrapping in rows of three). Images put on separate
 *   lines (line breaks) keep their size, one centered row per line.
 * - Mixed `align` values in one paragraph fall back to center; all left / all right keep it.
 */

import { Decoration, DecorationSet, type DocNode, Plugin, PluginKey } from '../../../core/editor';

export const imageAlignKey = new PluginKey<DecorationSet>('imageAlign');

export interface ImageParagraphLayout {
  align: 'left' | 'center' | 'right';
  /** Images on the busiest line (1 = single image per line). */
  perLine: number;
}

/** Layout of a paragraph made only of images (whitespace and line breaks allowed), else null. */
export function imageParagraphLayout(paragraph: DocNode): ImageParagraphLayout | null {
  if (paragraph.type.name !== 'paragraph' || paragraph.childCount === 0) return null;
  const aligns = new Set<string>();
  let images = 0;
  let onLine = 0;
  let perLine = 0;
  let ok = true;
  paragraph.forEach((child) => {
    if (!ok) return;
    if (child.type.name === 'image') {
      images++;
      onLine++;
      perLine = Math.max(perLine, onLine);
      const a = String(child.attrs.align ?? '');
      aligns.add(a === 'left' || a === 'right' ? a : 'center');
    } else if (child.type.name === 'hard_break') {
      onLine = 0;
    } else if (!(child.isText && !(child.text ?? '').trim())) {
      ok = false; // real text: the images are part of running text
    }
  });
  if (!ok || images === 0) return null;
  const align = aligns.size === 1 ? ([...aligns][0] as ImageParagraphLayout['align']) : 'center';
  return { align, perLine };
}

/** The alignment of an image-only paragraph ('center' by default), or null. */
export function standaloneImageAlign(paragraph: DocNode): 'left' | 'center' | 'right' | null {
  return imageParagraphLayout(paragraph)?.align ?? null;
}

/**
 * Tables written back to back (only a blank line between) are shown side by side: two take half
 * the width each, three or more a third. A paragraph between tables keeps them stacked.
 */
function addTableRuns(parent: DocNode, contentStart: number, decorations: Decoration[]): void {
  const runs: Array<Array<{ pos: number; size: number }>> = [];
  let run: Array<{ pos: number; size: number }> = [];
  parent.forEach((child, offset) => {
    if (child.type.name === 'table') {
      run.push({ pos: contentStart + offset, size: child.nodeSize });
    } else {
      if (run.length > 1) runs.push(run);
      run = [];
    }
  });
  if (run.length > 1) runs.push(run);
  for (const tables of runs) {
    const cols = tables.length >= 3 ? 3 : 2;
    for (const t of tables) {
      decorations.push(Decoration.node(t.pos, t.pos + t.size, { class: `pm-table-run pm-table-run-${cols}` }));
    }
  }
}

function buildDecorations(doc: DocNode): DecorationSet {
  const decorations: Decoration[] = [];
  addTableRuns(doc, 0, decorations);
  doc.descendants((node, pos) => {
    if (!node.isTextblock && node.type.name !== 'table' && node.childCount > 1) {
      addTableRuns(node, pos + 1, decorations); // tables inside quotes / list items
    }
    if (node.type.name === 'paragraph') {
      const layout = imageParagraphLayout(node);
      if (layout) {
        const multi =
          layout.perLine >= 3
            ? ' pm-image-multi pm-image-cols-3'
            : layout.perLine === 2
              ? ' pm-image-multi pm-image-cols-2'
              : '';
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: `pm-image-para pm-image-align-${layout.align}${multi}`
          })
        );
      }
      return false;
    }
    return !node.isTextblock;
  });
  return DecorationSet.create(doc, decorations);
}

export function createImageAlignPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: imageAlignKey,
    state: {
      init: (_config, state) => buildDecorations(state.doc),
      apply: (tr, prev, _old, next) => (tr.docChanged ? buildDecorations(next.doc) : prev)
    },
    props: {
      decorations: (state) => imageAlignKey.getState(state)
    }
  });
}
