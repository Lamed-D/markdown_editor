/**
 * @fileoverview Keeps the snapshot of the opened source (see `parseMarkdownPreserving`) in the
 * editor state, so a save still knows how the file ended and which link definitions it had
 * after every original block was edited. Tabs keep their states, so each tab keeps its own.
 */

import { Plugin, PluginKey, type EditorState } from '../../../core/editor';
import { sourceSnapshotOf, type SourceSnapshot } from '../../../core/markdown';

export const sourceSnapshotKey = new PluginKey<SourceSnapshot | undefined>('sourceSnapshot');

export function createSourceSnapshotPlugin(): Plugin<SourceSnapshot | undefined> {
  return new Plugin<SourceSnapshot | undefined>({
    key: sourceSnapshotKey,
    state: {
      init: (config) => (config.doc ? sourceSnapshotOf(config.doc) : undefined),
      // A transaction that replaces the whole document with parsed text carries that text's snapshot
      apply: (tr, value) =>
        (tr.getMeta(sourceSnapshotKey) as { snapshot?: SourceSnapshot } | undefined)?.snapshot ?? value
    }
  });
}

/** The snapshot of the source `state`'s document was opened from, if any. */
export function getSourceSnapshot(state: EditorState): SourceSnapshot | undefined {
  return sourceSnapshotKey.getState(state);
}
