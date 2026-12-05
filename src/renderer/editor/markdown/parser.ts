/**
 * @fileoverview Markdown-to-DocNode entry point wired to our self-implemented zero-dependency parser.
 */

import type { DocNode } from '../../../core/editor';
import { parseMarkdownPreserving, parseMarkdownWithSchema } from '../../../core/markdown';
import { editorSchema } from '../schema';

/**
 * Parses a Markdown string (CommonMark + GFM + extensions) into an immutable {@link DocNode}.
 */
export function parseMarkdown(markdown: string): DocNode {
  return parseMarkdownWithSchema(markdown, editorSchema);
}

/**
 * Parses a document that is being opened for editing and remembers its source, so that
 * {@link serializeDocument} writes the parts the user did not edit back unchanged.
 */
export function parseDocument(markdown: string): DocNode {
  return parseMarkdownPreserving(markdown, editorSchema);
}
