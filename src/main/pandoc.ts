/**
 * @fileoverview Pandoc command lookup and document import (with a plain HTML fallback).
 */

import { BrowserWindow, dialog } from 'electron';
import { execFile } from 'child_process';
import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import { extname } from 'path';
import { promisify } from 'util';
import { t } from '../shared/i18n';
import { logError } from './log';
import { showOpenError } from './documents';
import { state } from './state';

export const execFileAsync = promisify(execFile);

export function getPandocCommand(): string {
  return state.cachedSettings.pandocPath || 'pandoc';
}

function fallbackHtmlToMarkdown(html: string): string {
  const out = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(
      /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi,
      (_m, lvl, text) => `\n${'#'.repeat(Number(lvl))} ${text.replace(/<[^>]+>/g, '').trim()}\n\n`
    )
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
    .replace(/<img[^>]+src=["']([^"']+)["'][^>]*alt=["']([^"']*)["'][^>]*\/?>/gi, '![$2]($1)')
    .replace(/<br\s*\/?>/gi, '  \n')
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
  return out.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/**
 * Suggested document path for an imported file: next to the source, under a name that is not
 * taken. An existing `.md` is never handed out, or the first save would silently replace it.
 */
function freeMarkdownPathFor(sourcePath: string): string {
  const stem = sourcePath.replace(/\.[^.\\/]+$/, '');
  let candidate = `${stem}.md`;
  for (let i = 2; existsSync(candidate) && i < 1000; i++) candidate = `${stem}-${i}.md`;
  return candidate;
}

export async function importDocumentWithPandoc(
  targetWin: BrowserWindow | null
): Promise<{ filePath: string; content: string } | null> {
  if (!targetWin) return null;
  const result = await dialog.showOpenDialog(targetWin, {
    properties: ['openFile'],
    filters: [
      {
        name: t('filter.importable'),
        extensions: ['docx', 'epub', 'html', 'htm', 'tex', 'latex', 'rtf', 'odt', 'rst', 'org', 'wiki']
      },
      { name: t('filter.allFiles'), extensions: ['*'] }
    ]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const filePath = result.filePaths[0];
  const ext = extname(filePath).toLowerCase();

  try {
    const { stdout } = await execFileAsync(getPandocCommand(), [filePath, '-t', 'gfm', '--wrap=none', '-o', '-'], {
      maxBuffer: 20 * 1024 * 1024
    });
    return { filePath: freeMarkdownPathFor(filePath), content: stdout };
  } catch (err) {
    if (ext === '.html' || ext === '.htm') {
      try {
        const rawHtml = await readFile(filePath, 'utf8');
        return { filePath: freeMarkdownPathFor(filePath), content: fallbackHtmlToMarkdown(rawHtml) };
      } catch (readErr) {
        logError('import:read', readErr);
        await showOpenError(targetWin, filePath, readErr);
        return null;
      }
    }
    const msg = err instanceof Error ? err.message : String(err);
    await dialog.showMessageBox(targetWin, {
      type: 'warning',
      title: t('pandoc.requiredTitle'),
      message: t('pandoc.importRequired', { ext }),
      detail: t('pandoc.installHint', { error: msg }),
      buttons: [t('dialog.ok')]
    });
    return null;
  }
}
