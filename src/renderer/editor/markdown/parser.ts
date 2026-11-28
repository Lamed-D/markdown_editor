/**
 * @fileoverview Markdown-to-DocNode entry point wired to our self-implemented zero-dependency parser.
 */

import type { DocNode } from '../../../core/editor';
import { parseMarkdownWithSchema } from '../../../core/markdown';
import { editorSchema } from '../schema';

/**
 * Parses a Markdown string (CommonMark + GFM + extensions) into an immutable {@link DocNode}.
 */
export function parseMarkdown(markdown: string): DocNode {
  return parseMarkdownWithSchema(markdown, editorSchema);
}
