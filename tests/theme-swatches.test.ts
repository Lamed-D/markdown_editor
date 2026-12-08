import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { DARK_THEMES, THEME_LABELS, THEME_SWATCHES, type ThemeId } from '../src/shared/settings';

const css = readFileSync(join(__dirname, '../src/renderer/styles/themes.css'), 'utf8');

/** Reads one variable of a theme block (`:root` for the default theme). */
function themeVar(id: ThemeId, name: string): string | undefined {
  const selector = id === 'default' ? ':root {' : `:root[data-theme='${id}'] {`;
  const start = css.indexOf(selector);
  if (start < 0) return undefined;
  const block = css.slice(start, css.indexOf('}', start));
  return new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block)?.[1]?.toLowerCase();
}

describe('theme picker swatches', () => {
  it('match the theme colors in themes.css', () => {
    for (const id of Object.keys(THEME_LABELS) as ThemeId[]) {
      const swatch = THEME_SWATCHES[id];
      expect(swatch.bg, id).toBe(themeVar(id, 'bg-color'));
      expect(swatch.text, id).toBe(themeVar(id, 'text-color'));
      expect(swatch.accent, id).toBe(themeVar(id, 'accent-color'));
    }
  });
});

describe('dark themes', () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  it('are exactly the built-in themes with a dark page', () => {
    for (const id of Object.keys(THEME_LABELS) as ThemeId[]) {
      expect(DARK_THEMES.has(id), id).toBe(luminance(THEME_SWATCHES[id].bg) < 96);
    }
  });
});
