/**
 * @fileoverview `conf.user.json` allows comments; stripping them must not touch string values.
 */

import { describe, expect, it } from 'vitest';
import { stripJsonComments } from '../src/shared/settings';

describe('stripJsonComments', () => {
  it('removes line and block comments', () => {
    const raw = '{\n  // theme\n  "theme": "night", /* inline */\n  "fontSize": 16 // px\n}';
    expect(JSON.parse(stripJsonComments(raw))).toEqual({ theme: 'night', fontSize: 16 });
  });

  it('keeps comment-like text inside strings', () => {
    const raw = '{ "imageUploadCommand": "curl http://host/up /* keep */", "a": "x // y" }';
    expect(JSON.parse(stripJsonComments(raw))).toEqual({
      imageUploadCommand: 'curl http://host/up /* keep */',
      a: 'x // y'
    });
  });

  it('handles escaped quotes inside strings', () => {
    const raw = '{ "a": "say \\"hi\\" // not a comment" } // real comment';
    expect(JSON.parse(stripJsonComments(raw))).toEqual({ a: 'say "hi" // not a comment' });
  });

  it('tolerates an unterminated block comment', () => {
    expect(stripJsonComments('{} /* open')).toBe('{} ');
  });
});
