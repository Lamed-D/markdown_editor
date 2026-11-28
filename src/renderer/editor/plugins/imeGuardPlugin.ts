/**
 * @fileoverview Korean & CJK IME protection plugin.
 *
 * Prevents Chromium/Electron from interrupting Hangul syllable composition (`자소 조합`):
 * - Tracks `compositionstart` / `compositionend` without mutating surrounding DOM.
 * - Ignores `keyCode === 229` or `event.isComposing` keydown events.
 * - Dispatches a deferred post-composition commit tick so marker decorations refresh cleanly after commit.
 */

import { EditorState, EditorView, Plugin, PluginKey } from '../../../core/editor';

export interface ImeGuardState {
  composing: boolean;
}

export const imeGuardKey = new PluginKey<ImeGuardState>('imeGuard');
export const IME_STATE_META = 'imeGuard:state';
export const IME_COMMIT_META = 'imeGuard:commit';

/** Returns `true` when either the DOM view or the plugin state indicates active IME composition. */
export function isImeComposing(state: EditorState, view?: EditorView | null): boolean {
  if (view?.composing) return true;
  return imeGuardKey.getState(state)?.composing ?? false;
}

/** Returns `true` when a `KeyboardEvent` belongs to an active IME composition (`keyCode === 229`). */
export function isImeKeyEvent(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229 || event.which === 229;
}

/**
 * Creates the IME guard plugin protecting Hangul/CJK composition from premature DOM mutations.
 */
export function createImeGuardPlugin(): Plugin<ImeGuardState> {
  let activeView: EditorView | null = null;

  return new Plugin<ImeGuardState>({
    key: imeGuardKey,
    state: {
      init(): ImeGuardState {
        return { composing: false };
      },
      apply(tr, prev): ImeGuardState {
        const meta = tr.getMeta(IME_STATE_META) as boolean | undefined;
        if (typeof meta === 'boolean') {
          return { composing: meta };
        }
        return prev;
      }
    },
    view(editorView) {
      activeView = editorView;
      return {
        update(view) {
          activeView = view;
        },
        destroy() {
          activeView = null;
        }
      };
    },
    props: {
      handleKeyDown(view, event) {
        if (isImeKeyEvent(event) || isImeComposing(view.state, view)) {
          return false;
        }
        return false;
      },
      handleDOMEvents: {
        compositionstart(view) {
          if (!imeGuardKey.getState(view.state)?.composing) {
            view.dispatch(view.state.tr.setMeta(IME_STATE_META, true).setMeta('addToHistory', false));
          }
          return false;
        },
        compositionend(view) {
          if (imeGuardKey.getState(view.state)?.composing) {
            view.dispatch(view.state.tr.setMeta(IME_STATE_META, false).setMeta('addToHistory', false));
          }
          queueMicrotask(() => {
            if (!activeView || activeView.isDestroyed) return;
            activeView.dispatch(
              activeView.state.tr.setMeta(IME_COMMIT_META, true).setMeta('addToHistory', false)
            );
          });
          return false;
        }
      }
    }
  });
}
