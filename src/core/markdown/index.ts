/**
 * @fileoverview Public barrel exports for the self-implemented Markdown parser and serializer.
 */

export {
  isPreserveSingleLineBreak,
  parseInline,
  parseMarkdownWithLines,
  parseMarkdownWithSchema,
  setPreserveSingleLineBreak
} from './parser';
export {
  MarkdownSerializerState,
  serializeMarkdownDoc,
  serializeMarkdownDocWithMap,
  type SerializedBlock,
  type SerializeOptions
} from './serializer';
