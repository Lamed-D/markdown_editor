/**
 * @fileoverview A `Map` that holds at most `limit` entries and drops the least recently used
 * one when full. For render caches keyed by source text, which otherwise keep one entry for
 * every intermediate state of everything ever typed.
 */

export class BoundedMap<K, V> extends Map<K, V> {
  private readonly limit: number;

  constructor(limit: number) {
    super();
    this.limit = Math.max(1, limit);
  }

  /** Reading an entry marks it as recently used. */
  override get(key: K): V | undefined {
    if (!super.has(key)) return undefined;
    const value = super.get(key) as V;
    super.delete(key);
    super.set(key, value);
    return value;
  }

  override set(key: K, value: V): this {
    if (super.has(key)) super.delete(key);
    super.set(key, value);
    if (this.size > this.limit) {
      const oldest = this.keys().next();
      if (!oldest.done) super.delete(oldest.value);
    }
    return this;
  }
}
