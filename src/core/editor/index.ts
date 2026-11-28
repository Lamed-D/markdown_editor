/**
 * @fileoverview Public barrel exports for the self-implemented editor core.
 * Replaces all external `prosemirror-*` packages with a lightweight, IME-safe,
 * document engine tailored for Markdown editing.
 */

export * from './model';
export * from './selection';
export * from './transaction';
export * from './decoration';
export * from './state';
export * from './commands';
export * from './tables';
export * from './view';
