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
  parseMarkdownPreserving,
  serializeMarkdownPreserving,
  serializeMarkdownPreservingWithMap,
  sourceSnapshotOf,
  type SourceSnapshot
} from './preserve';
export {
  MarkdownSerializerState,
  serializeMarkdownDoc,
  serializeMarkdownDocWithMap,
  type SerializedBlock,
  type SerializeOptions
} from './serializer';
