/**
 * @fileoverview Spellcheck language setting: parsing what the user typed and choosing the
 * dictionaries the platform actually has.
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  mergeAppSettings,
  normalizeSpellcheckLanguages,
  pickSpellcheckLanguages
} from '../src/shared/settings';

describe('normalizeSpellcheckLanguages', () => {
  it('reads comma, space or semicolon separated text', () => {
    expect(normalizeSpellcheckLanguages('ko, en-US;de  fr-FR')).toEqual(['ko', 'en-US', 'de', 'fr-FR']);
  });

  it('drops malformed codes and duplicates (ignoring case)', () => {
    expect(normalizeSpellcheckLanguages(['ko', 'KO', 'en_US', '../x', 42, 'en-GB'])).toEqual(['ko', 'en-GB']);
  });

  it('falls back to the default when nothing usable is left', () => {
    expect(normalizeSpellcheckLanguages('')).toEqual(DEFAULT_SETTINGS.spellcheckLanguages);
    expect(normalizeSpellcheckLanguages(null)).toEqual(['ko', 'en-US']);
  });

  it('is applied when settings are loaded', () => {
    expect(mergeAppSettings({ spellcheckLanguages: ['de', 'de'] as string[] }).spellcheckLanguages).toEqual(['de']);
    expect(mergeAppSettings({}).spellcheckLanguages).toEqual(['ko', 'en-US']);
  });
});

describe('pickSpellcheckLanguages', () => {
  const available = ['en-GB', 'en-US', 'ko', 'de-DE'];

  it('keeps the wanted languages the platform offers, in its spelling', () => {
    expect(pickSpellcheckLanguages(['KO', 'en-us', 'xx'], available)).toEqual(['ko', 'en-US']);
  });

  it('falls back to en-US when none of the wanted languages exist', () => {
    expect(pickSpellcheckLanguages(['xx', 'yy'], available)).toEqual(['en-US']);
    expect(pickSpellcheckLanguages(['xx'], ['fr'])).toEqual([]);
  });
});
