/**
 * @fileoverview DocNode-to-Markdown entry point wired to our self-implemented serializer.
 */

import type { DocNode } from '../../../core/editor';
import { serializeMarkdownDoc } from '../../../core/markdown';

/**
 * Serializes an immutable {@link DocNode} tree back into lossless Markdown text.
 */
export function serializeMarkdown(doc: DocNode): string {
  return serializeMarkdownDoc(doc, { tightLists: true });
}
