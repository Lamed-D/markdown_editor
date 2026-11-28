/**
 * @fileoverview Small in-app input dialog. Electron does not implement `window.prompt()`
 * (it always returns null), so every "enter a value" flow (rename, new file, link/image URL)
 * uses this instead. IME-safe: Enter while composing Hangul does not submit.
 */

import { t } from '../shared/i18n';

export interface PromptField {
  name: string;
  label: string;
  value?: string;
  placeholder?: string;
}

export interface PromptOptions {
  title: string;
  message?: string;
  fields: PromptField[];
  okLabel?: string;
  /** Field that must be non-empty for OK to be accepted. */
  required?: string;
}

export function showPromptDialog(options: PromptOptions): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop prompt-backdrop';

    const box = document.createElement('div');
    box.className = 'prompt-dialog';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');

    const title = document.createElement('div');
    title.className = 'prompt-title';
    title.textContent = options.title;
    box.appendChild(title);

    if (options.message) {
      const msg = document.createElement('div');
      msg.className = 'prompt-message';
      msg.textContent = options.message;
      box.appendChild(msg);
    }

    const inputs = new Map<string, HTMLInputElement>();
    for (const field of options.fields) {
      const label = document.createElement('label');
      label.className = 'prompt-field';
      const span = document.createElement('span');
      span.textContent = field.label;
      const input = document.createElement('input');
      input.type = 'text';
      input.value = field.value ?? '';
      input.placeholder = field.placeholder ?? '';
      input.spellcheck = false;
      label.append(span, input);
      box.appendChild(label);
      inputs.set(field.name, input);
    }

    const actions = document.createElement('div');
    actions.className = 'prompt-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'toolbar-btn';
    cancelBtn.textContent = t('common.cancel');
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'toolbar-btn settings-primary-btn';
    okBtn.textContent = options.okLabel ?? t('common.ok');
    actions.append(cancelBtn, okBtn);
    box.appendChild(actions);

    backdrop.appendChild(box);
    document.body.appendChild(backdrop);

    const finish = (result: Record<string, string> | null) => {
      backdrop.remove();
      resolve(result);
    };
    const submit = () => {
      const values: Record<string, string> = {};
      for (const [name, input] of inputs) values[name] = input.value;
      if (options.required && !values[options.required]?.trim()) {
        inputs.get(options.required)?.focus();
        inputs.get(options.required)?.classList.add('is-invalid');
        return;
      }
      finish(values);
    };

    okBtn.addEventListener('click', submit);
    cancelBtn.addEventListener('click', () => finish(null));
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) finish(null);
    });
    box.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        submit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(null);
      }
    });

    const first = inputs.values().next().value as HTMLInputElement | undefined;
    first?.focus();
    first?.select();
  });
}
