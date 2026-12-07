/**
 * @fileoverview Recognises image bytes (PNG, JPEG, GIF, BMP, SVG, WebP …) and reads their pixel size
 * from the file header, without decoding the image. Pure functions, so they run in tests too.
 */
import { dirname, isAbsolute, resolve } from 'path';

export type ImageKind = 'png' | 'jpg' | 'gif' | 'bmp' | 'svg' | 'webp' | 'other';

export function sniffImage(data: Uint8Array): ImageKind {
  const b = data;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b.length >= 26 && b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  if (
    b.length >= 12 &&
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45
  )
    return 'webp';
  const head = new TextDecoder().decode(b.subarray(0, Math.min(b.length, 1024))).trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return 'svg';
  return 'other';
}

const u16be = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const u32be = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u16le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const i32le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);

function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  let o = 2;
  while (o + 9 < b.length) {
    if (b[o] !== 0xff) {
      o++;
      continue;
    }
    const marker = b[o + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      o += 2;
      continue;
    }
    const len = u16be(b, o + 2);
    // SOF0..SOF15 except DHT (C4), JPG (C8), DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: u16be(b, o + 5), width: u16be(b, o + 7) };
    }
    o += 2 + len;
  }
  return null;
}

function svgLength(v: string | undefined): number {
  if (!v) return 0;
  const m = /^\s*(\d*\.?\d+)\s*(px|pt|mm|cm|in)?\s*$/i.exec(v);
  if (!m) return 0;
  const n = Number(m[1]);
  const unit = (m[2] ?? 'px').toLowerCase();
  return unit === 'pt'
    ? (n * 96) / 72
    : unit === 'mm'
      ? (n * 96) / 25.4
      : unit === 'cm'
        ? (n * 96) / 2.54
        : unit === 'in'
          ? n * 96
          : n;
}

export function svgSize(text: string): { width: number; height: number } | null {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0];
  if (!tag) return null;
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1];
  let width = svgLength(attr('width'));
  let height = svgLength(attr('height'));
  const vb = attr('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (vb && vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
    if (!width && !height) [width, height] = [vb[2], vb[3]];
    else if (!height) height = (width * vb[3]) / vb[2];
    else if (!width) width = (height * vb[2]) / vb[3];
  }
  if (!width || !height) return { width: 300, height: 150 };
  return { width, height };
}

/** Pixel size from the header, or null when it cannot be read. */
export function imageSize(
  data: Uint8Array,
  kind: ImageKind = sniffImage(data)
): { width: number; height: number } | null {
  switch (kind) {
    case 'png':
      return data.length >= 24 ? { width: u32be(data, 16), height: u32be(data, 20) } : null;
    case 'gif':
      return { width: u16le(data, 6), height: u16le(data, 8) };
    case 'bmp':
      return { width: Math.abs(i32le(data, 18)), height: Math.abs(i32le(data, 22)) };
    case 'jpg':
      return jpegSize(data);
    case 'svg':
      return svgSize(new TextDecoder().decode(data));
    default:
      return null;
  }
}

/** Absolute path of a local image `src` (relative to the document's folder), or null for URLs. */
export function localImagePath(rawSrc: string, docPath: string | null): string | null {
  let src = rawSrc.trim().replace(/^<|>$/g, '');
  const mdlocal = /^mdlocal:.*[?&]path=([^&]+)/i.exec(src);
  if (mdlocal) {
    try {
      return decodeURIComponent(mdlocal[1]);
    } catch {
      return null;
    }
  }
  if (/^[a-z][a-z0-9+.-]+:/i.test(src) && !/^file:/i.test(src) && !/^[a-zA-Z]:[\\/]/.test(src)) return null;
  if (/^file:/i.test(src)) {
    try {
      src = decodeURIComponent(new URL(src).pathname.replace(/^\/([a-zA-Z]:)/, '$1'));
    } catch {
      src = src.replace(/^file:\/\/\/?/i, '');
    }
  } else {
    src = src.replace(/[?#].*$/, '');
    try {
      src = decodeURIComponent(src);
    } catch {
      // keep raw
    }
  }
  if (isAbsolute(src)) return src;
  return resolve(docPath ? dirname(docPath) : process.cwd(), src);
}
