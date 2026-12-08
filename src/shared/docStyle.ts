/**
 * @fileoverview Document styles: a layout layer on top of the colour theme. `default` is the
 * app's usual look; `study` is the study-note look (marker headings, lime table heads, cards,
 * cover page). The editor, HTML / PDF export and the Word export all read the same choice.
 */
import { parseDocStyle, type DocStyle, type DocStyleMode } from './exportModel';
import { extractFrontMatterProperty } from './htmlSanitize';

export { DOC_STYLES, parseDocStyle, type DocStyle, type DocStyleMode } from './exportModel';

/** The style a document asks for in its front matter (`style: study`), or null. */
export function frontMatterDocStyle(markdown: string): DocStyle | null {
  return parseDocStyle(extractFrontMatterProperty(markdown, 'style'));
}

/**
 * The style to show or export a document with. An explicit export choice wins, then the
 * document's own front matter (so the style travels with the file), then the app setting.
 */
export function resolveDocStyle(markdown: string, setting: DocStyle, mode: DocStyleMode = 'current'): DocStyle {
  if (mode !== 'current') return mode;
  return frontMatterDocStyle(markdown) ?? setting;
}

/** The front matter `title`, as one line (a cover title may be split with `|`), or null. */
export function frontMatterTitle(markdown: string): string | null {
  const title = extractFrontMatterProperty(markdown, 'title');
  return title ? title.replace(/\s*\|\s*/g, ' ').trim() || null : null;
}

/** Title page fields of a study-style document (front matter `cover: true`). */
export interface CoverInfo {
  eyebrow: string;
  title: string;
  subtitle: string;
}

/** The cover page a document asks for, or null when its front matter has no `cover: true`. */
export function frontMatterCover(markdown: string): CoverInfo | null {
  const flag = extractFrontMatterProperty(markdown, 'cover');
  if (!flag || !/^(true|yes|on)$/i.test(flag)) return null;
  const read = (key: string) => extractFrontMatterProperty(markdown, key) ?? '';
  const title = read('title');
  if (!title) return null;
  return { eyebrow: read('eyebrow'), title, subtitle: read('subtitle') };
}
