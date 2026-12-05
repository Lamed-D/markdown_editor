/**
 * @fileoverview The `mdlocal:` protocol that serves local images to the renderer.
 */

import { protocol } from 'electron';
import { readFile } from 'fs/promises';
import { extname, isAbsolute } from 'path';
import { logError } from './log';
import { isNetworkPath } from './pathPolicy';
import { pathGrants } from './security';

export const LOCAL_IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif'
};

export function registerMdlocalProtocol(): void {
  protocol.handle('mdlocal', async (request) => {
    try {
      const url = new URL(request.url);
      const targetPath = url.searchParams.get('path') ?? '';
      if (!targetPath) return new Response('Missing path', { status: 400 });
      const ext = extname(targetPath).toLowerCase();
      // Images only: this scheme must never become a way to read arbitrary local files
      const mime = LOCAL_IMAGE_MIME[ext];
      if (!mime || !isAbsolute(targetPath)) return new Response('Forbidden', { status: 403 });
      // A network path is only read on a share the user already opened a document or folder on
      if (isNetworkPath(targetPath) && !pathGrants.coversNetworkShare(targetPath)) {
        return new Response('Forbidden', { status: 403 });
      }
      const bytes = await readFile(targetPath);
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          'content-type': mime,
          'x-content-type-options': 'nosniff',
          // An SVG opened as a document (not as an <img>) must not run script
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox"
        }
      });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') logError('mdlocal', err);
      return new Response('Invalid local asset', { status: 404 });
    }
  });
}
