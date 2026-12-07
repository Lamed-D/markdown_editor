import { describe, expect, it } from 'vitest';
import { imageSize, localImagePath, sniffImage, svgSize } from '../src/main/export/imageInfo';

const png = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAEUlEQVR42mNk+M9QzwAEjDAGACCDAv8cI7IoAAAAAElFTkSuQmCC',
    'base64'
  )
);

describe('image info', () => {
  it('recognises formats and reads sizes from headers', () => {
    expect(sniffImage(png)).toBe('png');
    expect(imageSize(png)).toEqual({ width: 3, height: 2 });
    const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 10, 0, 20, 0]);
    expect(sniffImage(gif)).toBe('gif');
    expect(imageSize(gif)).toEqual({ width: 10, height: 20 });
    const svg = new TextEncoder().encode(
      '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"></svg>'
    );
    expect(sniffImage(svg)).toBe('svg');
    expect(imageSize(svg)).toEqual({ width: 200, height: 100 });
  });

  it('reads SVG sizes in units, with the view box filling in', () => {
    expect(svgSize('<svg width="96pt" height="1in">')).toEqual({ width: 128, height: 96 });
    expect(svgSize('<svg width="50" viewBox="0 0 100 40">')).toEqual({ width: 50, height: 20 });
    expect(svgSize('<svg>')).toEqual({ width: 300, height: 150 });
  });

  it('resolves local image paths and leaves URLs alone', () => {
    const doc = process.platform === 'win32' ? 'C:\\notes\\a.md' : '/notes/a.md';
    expect(localImagePath('img/x%20y.png', doc)?.replace(/\\/g, '/')).toMatch(/notes\/img\/x y\.png$/);
    expect(localImagePath('https://example.com/a.png', doc)).toBeNull();
    expect(localImagePath('mdlocal://local?path=%2Ftmp%2Fz.png', doc)).toBe('/tmp/z.png');
  });
});
