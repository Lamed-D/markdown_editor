/**
 * @fileoverview Immutable {@link EditorState} and extensible {@link Plugin} / {@link PluginKey}
 * architecture for managing editor state, decorations, and DOM event hooks.
 */

import { DecorationSet } from './decoration';
import { DocNode, Mark, Schema } from './model';
import { Selection } from './selection';
import { Transaction } from './transaction';
import type { EditorView } from './view';

/** Return value from {@link PluginSpec.view} bound to a mounted {@link EditorView}. */
export interface PluginView {
  update?: (view: EditorView, prevState: EditorState) => void;
  destroy?: () => void;
}

/** Event handlers and rendering hooks contributed by a {@link Plugin}. */
export interface EditorProps {
  decorations?: (state: EditorState) => DecorationSet | null | undefined;
  handleKeyDown?: (view: EditorView, event: KeyboardEvent) => boolean;
  handleTextInput?: (
    view: EditorView,
    from: number,
    to: number,
    text: string,
    deflt: () => Transaction
  ) => boolean;
  handleClick?: (view: EditorView, pos: number, event: MouseEvent) => boolean;
  handleClickOn?: (
    view: EditorView,
    pos: number,
    node: DocNode,
    nodePos: number,
    event: MouseEvent,
    direct: boolean
  ) => boolean;
  handleDrop?: (view: EditorView, event: DragEvent, slice: unknown, moved: boolean) => boolean;
  handlePaste?: (view: EditorView, event: ClipboardEvent) => boolean;
  handleDOMEvents?: Record<string, (view: EditorView, event: Event) => boolean>;
  editable?: (state: EditorState) => boolean;
  nodeViews?: Record<string, unknown>;
  clipboardTextSerializer?: (sliceDoc: DocNode) => string;
  clipboardTextParser?: (text: string) => DocNode | null;
}

/** Plugin state lifecycle callbacks. */
export interface StateField<T> {
  init: (config: EditorStateConfig, instance: EditorState) => T;
  apply: (tr: Transaction, value: T, oldState: EditorState, newState: EditorState) => T;
}

/** Configuration spec passed to `new Plugin(spec)`. */
export interface PluginSpec<T = unknown> {
  key?: PluginKey<T>;
  state?: StateField<T>;
  view?: (view: EditorView) => PluginView;
  props?: EditorProps;
  filterTransaction?: (tr: Transaction, state: EditorState) => boolean;
}

/** Configuration passed to `EditorState.create(...)`. */
export interface EditorStateConfig {
  schema?: Schema;
  doc?: DocNode;
  selection?: Selection;
  storedMarks?: readonly Mark[] | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  plugins?: readonly Plugin<any>[];
}

let pluginKeyCounter = 0;

/**
 * Typed key for accessing a plugin's isolated state slice from {@link EditorState}.
 */
export class PluginKey<T = unknown> {
  readonly key: string;

  constructor(name = 'plugin') {
    this.key = `${name}$${pluginKeyCounter++}`;
  }

  getState(state: EditorState): T | undefined {
    return state.getPluginState<T>(this);
  }
}

/**
 * Extensible plugin unit encapsulating state fields, DOM decorations, and event handlers.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export class Plugin<T = any> {
  readonly key: string;
  readonly spec: PluginSpec<T>;
  readonly props: EditorProps;

  constructor(spec: PluginSpec<T>) {
    this.spec = spec;
    this.key = spec.key ? spec.key.key : `anon$${pluginKeyCounter++}`;
    this.props = spec.props ?? {};
  }

  getState(state: EditorState): T | undefined {
    return state.getPluginStateKey<T>(this.key);
  }
}

/**
 * Immutable snapshot of the editor document, selection, stored marks, and plugin states.
 */
export class EditorState {
  readonly schema: Schema;
  readonly doc: DocNode;
  readonly selection: Selection;
  readonly storedMarks: readonly Mark[] | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly plugins: readonly Plugin<any>[];
  private readonly pluginStates: ReadonlyMap<string, unknown>;

  private constructor(
    schema: Schema,
    doc: DocNode,
    selection: Selection,
    storedMarks: readonly Mark[] | null,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    plugins: readonly Plugin<any>[],
    pluginStates: ReadonlyMap<string, unknown>
  ) {
    this.schema = schema;
    this.doc = doc;
    this.selection = selection;
    this.storedMarks = storedMarks;
    this.plugins = plugins;
    this.pluginStates = pluginStates;
  }

  /** Creates a fresh {@link Transaction} anchored to this state. */
  get tr(): Transaction {
    return new Transaction(this.doc, this.selection, this.storedMarks);
  }

  getPluginState<T>(pluginKey: PluginKey<T>): T | undefined {
    return this.pluginStates.get(pluginKey.key) as T | undefined;
  }

  getPluginStateKey<T>(key: string): T | undefined {
    return this.pluginStates.get(key) as T | undefined;
  }

  /** Applies a {@link Transaction} through all plugins to produce the next immutable {@link EditorState}. */
  apply(tr: Transaction): EditorState {
    for (const plugin of this.plugins) {
      if (plugin.spec.filterTransaction && !plugin.spec.filterTransaction(tr, this)) {
        return this;
      }
    }

    const nextStates = new Map<string, unknown>();
    const nextState = new EditorState(
      this.schema,
      tr.doc,
      tr.selection,
      tr.storedMarks,
      this.plugins,
      nextStates
    );

    for (const plugin of this.plugins) {
      if (plugin.spec.state) {
        const prevVal = this.pluginStates.get(plugin.key);
        nextStates.set(plugin.key, plugin.spec.state.apply(tr, prevVal, this, nextState));
      }
    }

    return nextState;
  }

  /** Constructs an initial {@link EditorState} from a schema, document, and plugin list. */
  static create(config: EditorStateConfig): EditorState {
    const doc = config.doc ?? config.schema?.topNodeType.createAndFill();
    if (!doc) throw new Error('EditorState.create requires either doc or schema');
    const schema = config.schema ?? doc.type.schema;
    const selection = config.selection ?? Selection.atStart(doc);
    const plugins = config.plugins ?? [];
    const pluginStates = new Map<string, unknown>();

    const state = new EditorState(
      schema,
      doc,
      selection,
      config.storedMarks ?? null,
      plugins,
      pluginStates
    );

    for (const plugin of plugins) {
      if (plugin.spec.state) {
        pluginStates.set(plugin.key, plugin.spec.state.init(config, state));
      }
    }

    return state;
  }
}
