/**
 * @fileoverview Loads the pictures an exported document refers to (local files relative to the
 * document, `file:` / `mdlocal:` URLs, data URIs, web images) and rasterizes SVG to PNG, for the
 * DOCX builder. Formats Word cannot embed (WebP, AVIF, ICO …) are converted to PNG.
 */
import { BrowserWindow, net } from 'electron';
import { readFile, stat } from 'fs/promises';
import type { DocxAssets, LoadedImage } from './docxBuilder';
import { imageSize, localImagePath, sniffImage } from './imageInfo';
import { isNetworkPathAllowed } from '../pathPolicy';
import { renderSvgToImage } from '../ipc/images';

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15000;

async function fetchBytes(url: string): Promise<Uint8Array | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await net.fetch(url, { signal: controller.signal });
    if (!resp.ok) return null;
    const buf = new Uint8Array(await resp.arrayBuffer());
    return buf.length <= MAX_IMAGE_BYTES ? buf : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Decodes an image Chromium can show into PNG in a hidden window (WebP, AVIF, ICO …). */
async function convertToPng(data: Uint8Array): Promise<{ png: Uint8Array; width: number; height: number } | null> {
  const win = new BrowserWindow({
    show: false,
    width: 100,
    height: 100,
    webPreferences: { offscreen: true, sandbox: true, javascript: true, contextIsolation: true }
  });
  try {
    await win.loadURL('data:text/html;charset=utf-8,<!doctype html><meta charset="utf-8">');
    const b64 = Buffer.from(data).toString('base64');
    const result = (await win.webContents.executeJavaScript(
      `new Promise((done) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth; c.height = img.naturalHeight;
          c.getContext('2d').drawImage(img, 0, 0);
          done({ url: c.toDataURL('image/png'), width: img.naturalWidth, height: img.naturalHeight });
        };
        img.onerror = () => done(null);
        img.src = 'data:image/*;base64,${b64}';
      })`
    )) as { url: string; width: number; height: number } | null;
    if (!result?.url?.startsWith('data:image/png;base64,')) return null;
    return {
      png: Uint8Array.from(Buffer.from(result.url.slice('data:image/png;base64,'.length), 'base64')),
      width: result.width,
      height: result.height
    };
  } catch {
    return null;
  } finally {
    win.destroy();
  }
}

async function rasterize(svg: string, width: number, height: number): Promise<Uint8Array | null> {
  const img = await renderSvgToImage({ svg, width, height, background: 'transparent' });
  return img.isEmpty() ? null : Uint8Array.from(img.toPNG());
}

/** Image loading and SVG rasterizing for a document at `docPath` (null = unsaved). */
export function createDocxAssets(docPath: string | null): DocxAssets {
  const cache = new Map<string, Promise<LoadedImage | null>>();

  const load = async (src: string): Promise<LoadedImage | null> => {
    let data: Uint8Array | null;
    const dataUri = /^data:image\/[a-z0-9+.-]+(;[^,]*)?,(.*)$/is.exec(src.trim());
    if (dataUri) {
      const isB64 = /;base64/i.test(dataUri[1] ?? '');
      data = isB64
        ? Uint8Array.from(Buffer.from(dataUri[2], 'base64'))
        : new TextEncoder().encode(decodeURIComponent(dataUri[2]));
    } else if (/^https?:/i.test(src.trim())) {
      data = await fetchBytes(src.trim());
    } else {
      const abs = localImagePath(src, docPath);
      if (!abs || !isNetworkPathAllowed(abs, docPath)) return null;
      try {
        if ((await stat(abs)).size > MAX_IMAGE_BYTES) return null;
        data = Uint8Array.from(await readFile(abs));
      } catch {
        return null;
      }
    }
    if (!data || data.length === 0) return null;

    const kind = sniffImage(data);
    if (kind === 'png' || kind === 'jpg' || kind === 'gif' || kind === 'bmp') {
      const size = imageSize(data, kind);
      if (!size || !size.width || !size.height) return null;
      return { data, type: kind, ...size };
    }
    if (kind === 'svg') {
      const size = imageSize(data, kind) ?? { width: 300, height: 150 };
      const fallback = await rasterize(new TextDecoder().decode(data), size.width, size.height);
      return fallback ? { data, type: 'svg', ...size, fallback } : null;
    }
    const converted = await convertToPng(data);
    return converted ? { data: converted.png, type: 'png', width: converted.width, height: converted.height } : null;
  };

  return {
    image(src) {
      let pending = cache.get(src);
      if (!pending) {
        pending = load(src).catch(() => null);
        cache.set(src, pending);
      }
      return pending;
    },
    rasterize
  };
}
