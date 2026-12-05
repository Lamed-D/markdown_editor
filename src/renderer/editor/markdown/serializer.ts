/**
 * @fileoverview DocNode-to-Markdown entry point wired to our self-implemented serializer.
 */

import type { DocNode } from '../../../core/editor';
import { serializeMarkdownDoc, serializeMarkdownPreserving, type SourceSnapshot } from '../../../core/markdown';

/**
 * Serializes an immutable {@link DocNode} tree back into Markdown text (normalized, see the core serializer).
 */
export function serializeMarkdown(doc: DocNode): string {
  return serializeMarkdownDoc(doc);
}

/**
 * The text a save writes: blocks unedited since the document was opened (see `parseDocument`)
 * keep their original source; only edited blocks are serialized. `snapshot` is the opened
 * document's snapshot kept with the editor state (see `sourceSnapshotPlugin`).
 */
export function serializeDocument(doc: DocNode, snapshot?: SourceSnapshot): string {
  return serializeMarkdownPreserving(doc, snapshot);
}
