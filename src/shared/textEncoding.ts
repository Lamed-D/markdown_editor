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
