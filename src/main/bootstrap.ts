/**
 * @fileoverview First module the main process loads: registers the `mdlocal` scheme, fixes the userData
 * folder (before anything reads it), starts the log and installs the process-level error handlers.
 */

import { app, dialog, protocol } from 'electron';
import { join } from 'path';
import { initLog, logError } from './log';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'mdlocal',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  }
]);

// Keep one settings folder (%APPDATA%\markdown-editor) for `npm run dev` and the packaged exe,
// whose product name ("MarkdownEditor") would otherwise select a different folder.
// `MD_EDITOR_USER_DATA` overrides it (used by automated checks so they never touch real settings).
app.setPath('userData', process.env['MD_EDITOR_USER_DATA'] || join(app.getPath('appData'), 'markdown-editor'));

initLog(join(app.getPath('userData'), 'logs'));

process.on('unhandledRejection', (reason) => logError('unhandledRejection', reason));

process.on('uncaughtException', (err) => {
  logError('uncaughtException', err);
  // Keep Electron's default behaviour of telling the user; the log keeps the full stack
  dialog.showErrorBox(app.getName(), err instanceof Error ? (err.stack ?? err.message) : String(err));
});
