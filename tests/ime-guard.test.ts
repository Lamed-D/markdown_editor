import { describe, expect, it } from 'vitest';
import { TextSelection } from '../src/core/editor';
import { createMarkdownEditor } from '../src/renderer/editor/createEditor';
import { imeGuardKey, isImeComposing } from '../src/renderer/editor/plugins/imeGuardPlugin';
import { markerRevealKey } from '../src/renderer/editor/plugins/markerRevealPlugin';

describe('Korean IME guard & composition safety', () => {
  it('freezes marker decoration mutations during compositionstart..compositionend and commits cleanly afterward', async () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);

    const editor = createMarkdownEditor(mount, '앞 **한글** 뒤', { enableTableToolbar: false });
    const { view } = editor;
    // Markers only show while the editor has focus
    view.focus();
    await new Promise((r) => setTimeout(r, 0));

    // Place cursor outside bold first (no markers revealed)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    expect(mount.querySelectorAll('.pm-md-meta').length).toBe(0);

    // Start IME composition
    view.dom.dispatchEvent(new CompositionEvent('compositionstart', { data: '' }));
    expect(isImeComposing(view.state, view)).toBe(true);
    expect(imeGuardKey.getState(view.state)?.composing).toBe(true);

    // Even if selection moves onto **한글** during composition, decorations must stay frozen (no DOM widget insertion mid-IME)
    const beforeSet = markerRevealKey.getState(view.state);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 4)));
    expect(mount.querySelectorAll('.pm-md-meta').length).toBe(0);
    expect(markerRevealKey.getState(view.state)?.find().length).toBe(beforeSet?.find().length ?? 0);

    // Insert composed Hangul text inside **한글** (pos 4, between '한' and '글') and fire compositionend
    view.dispatch(view.state.tr.insertText('가나다', 4));
    view.dom.dispatchEvent(new CompositionEvent('compositionend', { data: '가나다' }));
    expect(isImeComposing(view.state, view)).toBe(false);

    // Wait microtask for post-composition refresh
    await Promise.resolve();
    const metas = Array.from(mount.querySelectorAll('.pm-md-meta')).map((el) => el.textContent);
    expect(metas).toEqual(['**', '**']);
    expect(editor.getMarkdown()).toContain('**한가나다글**');

    editor.destroy();
    mount.remove();
  });

  it('ignores keyCode 229 / isComposing keydown events so Backspace/Enter do not intercept IME', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);

    const editor = createMarkdownEditor(mount, '# 제목', { enableTableToolbar: false });
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));

    const imeBackspace = new KeyboardEvent('keydown', {
      key: 'Process',
      keyCode: 229,
      bubbles: true,
      cancelable: true
    });
    Object.defineProperty(imeBackspace, 'isComposing', { value: true });
    view.dom.dispatchEvent(imeBackspace);

    // Heading must NOT be downgraded while IME keyCode 229 is active
    expect(view.state.doc.firstChild?.type.name).toBe('heading');

    editor.destroy();
    mount.remove();
  });
});
