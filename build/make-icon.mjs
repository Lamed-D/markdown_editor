/**
 * Generates the app icon (build/icon.png 512px + build/icon.ico 16–256px) without external tools.
 * Design: rounded blue square with a white "M" and a down arrow (Markdown mark).
 * Run: node build/make-icon.mjs
 */
import { writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { deflateSync } from 'zlib';

const here = dirname(fileURLToPath(import.meta.url));

// Shapes are defined on a 100x100 canvas
const M_POLY = [
  [18, 70],
  [18, 30],
  [28, 30],
  [38, 46],
  [48, 30],
  [58, 30],
  [58, 70],
  [48, 70],
  [48, 47],
  [38, 62],
  [28, 47],
  [28, 70]
];
const ARROW_POLY = [
  [67, 30],
  [77, 30],
  [77, 52],
  [86, 52],
  [72, 70],
  [58, 52],
  [67, 52]
];

function inPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inRoundedRect(x, y, r) {
  const min = 4;
  const max = 96;
  if (x < min || x > max || y < min || y > max) return false;
  const cx = Math.min(Math.max(x, min + r), max - r);
  const cy = Math.min(Math.max(y, min + r), max - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function render(size) {
  const px = Buffer.alloc(size * size * 4);
  const ss = 4; // supersampling per axis
  for (let py = 0; py < size; py++) {
    for (let pxl = 0; pxl < size; pxl++) {
      let bgCov = 0;
      let fgCov = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = ((pxl + (sx + 0.5) / ss) / size) * 100;
          const y = ((py + (sy + 0.5) / ss) / size) * 100;
          if (inRoundedRect(x, y, 18)) {
            bgCov++;
            if (inPolygon(x, y, M_POLY) || inPolygon(x, y, ARROW_POLY)) fgCov++;
          }
        }
      }
      const n = ss * ss;
      const a = bgCov / n;
      const f = bgCov ? fgCov / bgCov : 0;
      // Vertical gradient #3b82f6 -> #1d4ed8
      const t = py / size;
      const br = 0x3b + (0x1d - 0x3b) * t;
      const bg = 0x82 + (0x4e - 0x82) * t;
      const bb = 0xf6 + (0xd8 - 0xf6) * t;
      const i = (py * size + pxl) * 4;
      px[i] = Math.round(br * (1 - f) + 255 * f);
      px[i + 1] = Math.round(bg * (1 - f) + 255 * f);
      px[i + 2] = Math.round(bb * (1 - f) + 255 * f);
      px[i + 3] = Math.round(a * 255);
    }
  }
  return px;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(size) {
  const rgba = render(size);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function encodeIco(sizes) {
  const images = sizes.map((s) => ({ size: s, data: encodePng(s) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const img of images) {
    const e = Buffer.alloc(16);
    e[0] = img.size >= 256 ? 0 : img.size;
    e[1] = img.size >= 256 ? 0 : img.size;
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bpp
    e.writeUInt32LE(img.data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += img.data.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

writeFileSync(join(here, 'icon.png'), encodePng(512));
writeFileSync(join(here, 'icon.ico'), encodeIco([16, 24, 32, 48, 64, 128, 256]));
console.log('build/icon.png, build/icon.ico generated');
