/**
 * @fileoverview Public barrel exports for the self-implemented Markdown parser and serializer.
 */

export {
  isPreserveSingleLineBreak,
  parseInline,
  parseMarkdownWithSchema,
  setPreserveSingleLineBreak
} from './parser';
export { MarkdownSerializerState, serializeMarkdownDoc, type SerializeOptions } from './serializer';
