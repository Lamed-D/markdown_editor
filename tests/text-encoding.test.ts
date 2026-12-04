/**
 * @fileoverview Encoding round trips: a file must be written back in the encoding it was read in.
 */

import { describe, expect, it } from 'vitest';
import { decodeTextBuffer, encodeText, hasByteOrderMark } from '../src/shared/textEncoding';

const SAMPLE = '# 제목\r\n한글 abc 123 — 끝\n';

describe('encodeText', () => {
  it('round-trips EUC-KR bytes exactly', () => {
    const original = Uint8Array.from([0xc7, 0xd1, 0xb1, 0xdb, 0x20, 0x61, 0x62, 0x63, 0x0d, 0x0a]);
    const { text, encoding } = decodeTextBuffer(original);
    expect(encoding).toBe('euc-kr');
    expect(text).toBe('한글 abc\r\n');
    expect(Array.from(encodeText(text, encoding) ?? [])).toEqual(Array.from(original));
  });

  it('returns null when a character does not exist in the legacy encoding', () => {
    expect(encodeText('한글 😀', 'euc-kr')).toBeNull();
    expect(encodeText('한글', 'windows-1252')).toBeNull();
  });

  it.each(['shift_jis', 'big5', 'windows-1252'])('round-trips %s', (encoding) => {
    const text = encoding === 'shift_jis' ? 'こんにちは abc' : encoding === 'big5' ? '你好 abc' : 'café £5';
    const bytes = encodeText(text, encoding);
    expect(bytes).not.toBeNull();
    expect(new TextDecoder(encoding).decode(bytes ?? new Uint8Array())).toBe(text);
  });

  it.each([
    ['utf-16le', [0xff, 0xfe]],
    ['utf-16be', [0xfe, 0xff]],
    ['utf-8', [0xef, 0xbb, 0xbf]]
  ] as const)('keeps the %s byte-order mark and text', (encoding, mark) => {
    const bytes = encodeText(SAMPLE, encoding, true) ?? new Uint8Array();
    expect(Array.from(bytes.subarray(0, mark.length))).toEqual([...mark]);
    expect(hasByteOrderMark(bytes)).toBe(true);
    expect(decodeTextBuffer(bytes)).toEqual({ text: SAMPLE, encoding });
  });

  it('writes UTF-8 without a mark by default', () => {
    const bytes = encodeText(SAMPLE, 'utf-8') ?? new Uint8Array();
    expect(hasByteOrderMark(bytes)).toBe(false);
    expect(new TextDecoder().decode(bytes)).toBe(SAMPLE);
  });

  it('encodes astral characters in UTF-16', () => {
    const bytes = encodeText('a😀', 'utf-16le') ?? new Uint8Array();
    expect(new TextDecoder('utf-16le').decode(bytes)).toBe('a😀');
  });

  it('returns null for an unknown encoding', () => {
    expect(encodeText('abc', 'not-an-encoding')).toBeNull();
  });
});
