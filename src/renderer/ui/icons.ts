/**
 * @fileoverview Hand-drawn inline SVG icon set (24×24 grid, stroke-based, `currentColor`)
 * used by the context menus, status bar and sidebar footer. Original artwork for this project.
 */

const PATHS = {
  cut: '<circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/><path d="M8.1 15.9 19 4M15.9 15.9 5 4"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 8.5V5.5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3"/>',
  paste:
    '<rect x="5" y="4.5" width="14" height="17" rx="2"/><path d="M9 4.5V3.8c0-.7.5-1.3 1.2-1.3h3.6c.7 0 1.2.6 1.2 1.3v.7"/><path d="M9 11h6M9 15h4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M9 7V4h6v3"/>',
  bold: '<path d="M7 4h6.5a4 4 0 0 1 0 8H7zM7 12h7.5a4 4 0 0 1 0 8H7z"/>',
  italic: '<path d="M14 4h5M5 20h5M15.5 4 8.5 20"/>',
  code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4L12 5.6"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/>',
  quote:
    '<path d="M4 18v-5.5C4 9 5.8 6.6 9 6M9 13H5.2M14 18v-5.5C14 9 15.8 6.6 19 6M19 13h-3.8"/><path d="M4 13h5v5H4zM14 13h5v5h-5z"/>',
  orderedList:
    '<path d="M10 6h11M10 12h11M10 18h11"/><path d="M4 4.5h1.5V9M4 9h3M3.8 13.6c.3-.6 1-1 1.6-.9.8.1 1.3.8 1 1.6L4 18h3"/>',
  bulletList:
    '<path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4.5" cy="6" r="1.2"/><circle cx="4.5" cy="12" r="1.2"/><circle cx="4.5" cy="18" r="1.2"/>',
  taskList: '<circle cx="12" cy="12" r="8.5"/><path d="m8.2 12.3 2.6 2.6 5-5.4"/>',
  outdent: '<path d="M21 5H3M21 19H3M21 12h-9M7 9l-3 3 3 3"/>',
  indent: '<path d="M21 5H3M21 19H3M21 12h-9M4 9l3 3-3 3"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  chevronLeft: '<path d="m15 6-6 6 6 6"/>',
  chevronRight: '<path d="m9 6 6 6-6 6"/>',
  sourceCode: '<path d="m9 8-4 4 4 4M15 8l4 4-4 4"/>',
  outline: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  more: '<circle cx="12" cy="5.5" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="12" cy="18.5" r="1.3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  folder: '<path d="M3 7.5V18a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9.5a2 2 0 0 0-2-2h-7L10 5H5a2 2 0 0 0-2 2.5z"/>',
  folderOpen:
    '<path d="M3 18V7a2 2 0 0 1 2-2h5l2 2.5h6a2 2 0 0 1 2 2V11"/><path d="M3 18l2.6-6.2A1.5 1.5 0 0 1 7 11h14l-3 7.4a1.5 1.5 0 0 1-1.4.9H4.4A1.4 1.4 0 0 1 3 18z"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  caretRight: '<path d="m10 7 5 5-5 5" />',
  caretDown: '<path d="m7 10 5 5 5-5" />',
  closeCircle: '<circle cx="12" cy="12" r="8.5"/><path d="m9.2 9.2 5.6 5.6M14.8 9.2l-5.6 5.6"/>',
  groupFolders: '<path d="M4 8.5h16V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M4 8.5 6 5h12l2 3.5M9.5 12.5h5"/>'
} as const;

/** Glyphs drawn to the right of the sort-direction arrow (x 11–21). */
const SORT_GLYPHS = {
  natural: '<path d="M12.6 9.2 14.4 8v8.5"/><path d="M17.2 9.6a1.7 1.7 0 1 1 2.8 1.4l-2.8 5.5H20.6"/>',
  name: '<path d="m12.2 17 3.6-9.5 3.6 9.5M13.5 13.8h4.6"/>',
  modified: '<circle cx="16.2" cy="12.2" r="4.9"/><path d="M16.2 9.6v2.6l1.8 1.2"/>',
  created: '<path d="M13 6.5h4.2l3 3V18H13z"/><path d="M17.2 6.5v3h3"/>'
} as const;

export type SortGlyph = keyof typeof SORT_GLYPHS;

/** Sort-mode icon: a direction arrow (up = default order, down = reversed) plus a mode glyph. */
export function sortIconSvg(mode: SortGlyph, reversed: boolean, size = 16): string {
  const arrow = reversed ? '<path d="M6.5 5.5v13M3.5 15.5l3 3 3-3"/>' : '<path d="M6.5 18.5v-13M3.5 8.5l3-3 3 3"/>';
  return (
    `<svg class="ui-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" ` +
    `stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
    `${arrow}${SORT_GLYPHS[mode]}</svg>`
  );
}

export type IconName = keyof typeof PATHS;

/** Returns an SVG markup string for `name` (default 16px). */
export function iconSvg(name: IconName, size = 16): string {
  return (
    `<svg class="ui-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" ` +
    `stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
    `${PATHS[name]}</svg>`
  );
}

/** Creates a detached SVG element for `name`. */
export function createIcon(name: IconName, size = 16): SVGElement {
  const holder = document.createElement('span');
  holder.innerHTML = iconSvg(name, size);
  return holder.firstElementChild as SVGElement;
}
