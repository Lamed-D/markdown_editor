/**
 * @fileoverview Text file decoding shared by the main process and tests:
 * BOM detection, strict UTF-8 with EUC-KR/CP949 fallback, and explicit encodings.
 */

/**
 * Decodes file bytes. Honors BOMs, tries strict UTF-8, and falls back to EUC-KR/CP949
 * (the most common legacy encoding for Korean Windows users) when UTF-8 is invalid.
 */
export function decodeTextBuffer(buf: Uint8Array, encoding?: string | null): { text: string; encoding: string } {
  if (encoding) {
    try {
      return { text: new TextDecoder(encoding).decode(buf), encoding };
    } catch {
      // Unknown label: fall through to auto-detect
    }
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(buf.subarray(3)), encoding: 'utf-8' };
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'utf-16le' };
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(buf.subarray(2)), encoding: 'utf-16be' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
  } catch {
    try {
      return { text: new TextDecoder('euc-kr').decode(buf), encoding: 'euc-kr' };
    } catch {
      return { text: new TextDecoder('utf-8').decode(buf), encoding: 'utf-8' };
    }
  }
}

/** Whether the bytes start with a UTF-8 / UTF-16 byte-order mark. */
export function hasByteOrderMark(buf: Uint8Array): boolean {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return true;
  return buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff));
}

function canonicalLabel(encoding: string): string {
  try {
    return new TextDecoder(encoding).encoding.toLowerCase();
  } catch {
    return encoding.trim().toLowerCase();
  }
}

/** Character → bytes tables for legacy encodings, built once per encoding from the decoder. */
const reverseTables = new Map<string, Map<string, number[]> | null>();

/**
 * The platform can decode legacy encodings (EUC-KR, Shift_JIS, Big5, Windows-1252...) but
 * cannot encode them. Decoding every one- and two-byte sequence gives the inverse mapping.
 */
function getReverseTable(label: string): Map<string, number[]> | null {
  const cached = reverseTables.get(label);
  if (cached !== undefined) return cached;
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(label, { fatal: true });
  } catch {
    reverseTables.set(label, null);
    return null;
  }
  const table = new Map<string, number[]>();
  const add = (bytes: number[]): void => {
    let text: string;
    try {
      text = decoder.decode(new Uint8Array(bytes));
    } catch {
      return;
    }
    // Exactly one character, and the first byte sequence found for it wins
    if (text.length === 0 || [...text].length !== 1 || text === '\ufffd' || table.has(text)) return;
    table.set(text, bytes);
  };
  for (let b = 0; b <= 0xff; b++) add([b]);
  for (let lead = 0x81; lead <= 0xfe; lead++) {
    for (let trail = 0x40; trail <= 0xfe; trail++) add([lead, trail]);
  }
  reverseTables.set(label, table);
  return table;
}

function encodeUtf16(text: string, littleEndian: boolean, bom: boolean): Uint8Array {
  const out = new Uint8Array((text.length + (bom ? 1 : 0)) * 2);
  const view = new DataView(out.buffer);
  let offset = 0;
  if (bom) {
    view.setUint16(0, 0xfeff, littleEndian);
    offset = 2;
  }
  for (let i = 0; i < text.length; i++, offset += 2) view.setUint16(offset, text.charCodeAt(i), littleEndian);
  return out;
}

/**
 * Encodes text for writing in `encoding`, so a file keeps the encoding it was opened with.
 * Returns `null` when the encoding is unknown or a character has no representation in it
 * (the caller then decides, typically by falling back to UTF-8 and telling the user).
 */
export function encodeText(text: string, encoding: string, bom = false): Uint8Array | null {
  const label = canonicalLabel(encoding);
  if (label === 'utf-8') {
    const body = new TextEncoder().encode(text);
    if (!bom) return body;
    const out = new Uint8Array(body.length + 3);
    out.set([0xef, 0xbb, 0xbf]);
    out.set(body, 3);
    return out;
  }
  if (label === 'utf-16le') return encodeUtf16(text, true, bom);
  if (label === 'utf-16be') return encodeUtf16(text, false, bom);

  const table = getReverseTable(label);
  if (!table) return null;
  const bytes: number[] = [];
  for (const ch of text) {
    const seq = table.get(ch);
    if (!seq) return null;
    for (const b of seq) bytes.push(b);
  }
  return Uint8Array.from(bytes);
}
