import { describe, expect, it } from 'vitest';
import { BoundedMap } from '../src/shared/boundedMap';

describe('BoundedMap', () => {
  it('drops the oldest entry when full', () => {
    const map = new BoundedMap<string, number>(2);
    map.set('a', 1).set('b', 2).set('c', 3);
    expect([...map.keys()]).toEqual(['b', 'c']);
  });

  it('keeps an entry that was read recently', () => {
    const map = new BoundedMap<string, number>(2);
    map.set('a', 1).set('b', 2);
    expect(map.get('a')).toBe(1);
    map.set('c', 3);
    expect([...map.keys()]).toEqual(['a', 'c']);
    expect(map.get('b')).toBeUndefined();
  });

  it('replaces a value without growing', () => {
    const map = new BoundedMap<string, number>(2);
    map.set('a', 1).set('a', 5);
    expect(map.size).toBe(1);
    expect(map.get('a')).toBe(5);
  });

  it('stores undefined values and reports them as present', () => {
    const map = new BoundedMap<string, number | undefined>(2);
    map.set('a', undefined);
    expect(map.has('a')).toBe(true);
    expect(map.get('a')).toBeUndefined();
  });
});
