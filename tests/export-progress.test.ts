import { describe, expect, it } from 'vitest';
import { countDocxAssets } from '../src/main/export/progress';
import type { ExportDoc } from '../src/shared/exportModel';

describe('countDocxAssets', () => {
  it('counts images and pictures without a PNG, in blocks and footnotes', () => {
    const svg = { svg: '<svg/>', width: 10, height: 10, alt: 'x' };
    const doc = {
      title: 't',
      meta: {},
      blocks: [
        { type: 'paragraph', content: [{ type: 'image', image: { src: 'a.png', alt: '' } }] },
        { type: 'math', graphic: svg },
        { type: 'diagram', graphic: { ...svg, png: 'AAAA' } },
        { type: 'paragraph', content: [{ type: 'math', graphic: svg }] }
      ],
      footnotes: [{ label: '1', content: [{ type: 'image', image: { src: 'b.png', alt: 'b' } }] }]
    } as unknown as ExportDoc;
    // the builder draws a shared graphic once per use, so it counts once per use
    expect(countDocxAssets(doc)).toBe(4);
  });
});
