/**
 * @fileoverview IPC for the clipboard, native edit commands and the spellchecker (HTML context menu).
 */

import { clipboard } from 'electron';
import { handleIpc } from '../security';

export function registerEditIpc(): void {
  handleIpc('clipboard:write', async (_evt, payload: { text?: string }) => {
    clipboard.writeText(payload.text ?? '');
  });

  handleIpc('clipboard:readText', async () => clipboard.readText());

  // ---- Context menu support (HTML menu in the renderer) ----

  handleIpc('edit:native', async (evt, cmd: string) => {
    const wc = evt.sender;
    switch (cmd) {
      case 'cut':
        wc.cut();
        break;
      case 'copy':
        wc.copy();
        break;
      case 'paste':
        wc.paste();
        break;
      case 'delete':
        wc.delete();
        break;
      case 'selectAll':
        wc.selectAll();
        break;
    }
  });

  handleIpc('spell:replace', async (evt, word: string) => {
    if (typeof word === 'string') evt.sender.replaceMisspelling(word);
  });

  handleIpc('spell:addWord', async (evt, word: string) => {
    if (typeof word === 'string' && word) evt.sender.session.addWordToSpellCheckerDictionary(word);
  });

  /** Dictionaries the settings page can offer, and the ones in use. */
  handleIpc('spell:languages', async (evt) => {
    const ses = evt.sender.session;
    return {
      available: process.platform === 'darwin' ? [] : [...ses.availableSpellCheckerLanguages],
      active: process.platform === 'darwin' ? [] : ses.getSpellCheckerLanguages(),
      osManaged: process.platform === 'darwin'
    };
  });
}
