/**
 * @fileoverview CodeMirror key bindings used by every embedded CodeMirror (source mode, block
 * source panel, code blocks, math editor).
 *
 * CodeMirror's `defaultKeymap` binds Mod-/ to "toggle comment". In this app Ctrl+/ switches
 * between the rendered view and source mode, so the comment binding is removed: otherwise one
 * Ctrl+/ both switched modes and wrapped the current line in `<!-- -->` (marking the file as
 * modified even though the user only looked at the source).
 */

import { defaultKeymap } from '@codemirror/commands';
import type { KeyBinding } from '@codemirror/view';

/** Keys reserved for app commands that CodeMirror must not handle. */
const APP_RESERVED_KEYS = new Set(['Mod-/']);

export const appDefaultKeymap: readonly KeyBinding[] = defaultKeymap.filter(
  (binding) => !binding.key || !APP_RESERVED_KEYS.has(binding.key)
);
