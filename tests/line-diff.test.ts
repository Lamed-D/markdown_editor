import { describe, expect, it } from 'vitest';
import { diffLines, diffStats } from '../src/shared/lineDiff';

const rebuild = (lines: ReturnType<typeof diffLines>, side: 'old' | 'new') =>
  lines
    .filter((l) => l.op === 'same' || l.op === (side === 'old' ? 'del' : 'add'))
    .map((l) => l.text)
    .join('\n');

describe('diffLines', () => {
  it('reports no change for equal text', () => {
    const d = diffLines('a\nb', 'a\nb');
    expect(d.every((l) => l.op === 'same')).toBe(true);
    expect(diffStats(d)).toEqual({ added: 0, removed: 0 });
  });
  it('finds an inserted, removed and changed line', () => {
    const d = diffLines('a\nb\nc\nd', 'a\nB\nc\nd\ne');
    expect(diffStats(d)).toEqual({ added: 2, removed: 1 });
    expect(d.find((l) => l.op === 'del')?.text).toBe('b');
  });
  it('rebuilds both sides exactly', () => {
    const oldT = '# T\n\none\ntwo\nthree\n\nend';
    const newT = '# T\n\nzero\none\nthree\nfour\n\nend\n';
    const d = diffLines(oldT, newT);
    expect(rebuild(d, 'old')).toBe(oldT);
    expect(rebuild(d, 'new')).toBe(newT);
  });
  it('falls back to a replaced run for huge middles', () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join('\n');
    const b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join('\n');
    const d = diffLines(a, b);
    expect(diffStats(d)).toEqual({ added: 3000, removed: 3000 });
    expect(rebuild(d, 'new')).toBe(b);
  });
});
