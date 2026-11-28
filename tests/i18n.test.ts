import { afterEach, describe, expect, it } from 'vitest';
import {
  getLocale,
  localeFromTag,
  menuLabel,
  messageKeys,
  resolveLocale,
  setLocale,
  t
} from '../src/shared/i18n';
import { MENU_LABELS_EN } from '../src/shared/i18n/menuLabels';
import { getHelpGuide, getSampleDoc, helpGuideCommandId, HELP_GUIDE_ORDER } from '../src/shared/helpGuides';
import { mergeAppSettings } from '../src/shared/settings';
import { effectiveAccelerator } from '../src/shared/shortcuts';

afterEach(() => setLocale('ko'));

describe('locale resolution', () => {
  it('maps OS language tags to ko or en', () => {
    expect(localeFromTag('ko-KR')).toBe('ko');
    expect(localeFromTag('ko')).toBe('ko');
    expect(localeFromTag('en-US')).toBe('en');
    expect(localeFromTag('ja-JP')).toBe('en');
    expect(localeFromTag('')).toBe('en');
  });

  it('auto follows the first OS language; an explicit setting wins', () => {
    expect(resolveLocale('auto', ['ko-KR', 'en-US'])).toBe('ko');
    expect(resolveLocale('auto', ['en-US', 'ko-KR'])).toBe('en');
    expect(resolveLocale('auto', ['ja'])).toBe('en');
    expect(resolveLocale('auto', [])).toBe('en');
    expect(resolveLocale('en', ['ko-KR'])).toBe('en');
    expect(resolveLocale('ko', ['en-US'])).toBe('ko');
  });

  it('settings default to auto and reject unknown languages', () => {
    expect(mergeAppSettings({}).language).toBe('auto');
    expect(mergeAppSettings({ language: 'en' }).language).toBe('en');
    expect(mergeAppSettings({ language: 'fr' as never }).language).toBe('auto');
  });
});

describe('messages', () => {
  it('ko and en dictionaries have the same keys and no empty values', () => {
    expect(messageKeys('en').sort()).toEqual(messageKeys('ko').sort());
    for (const locale of ['ko', 'en'] as const) {
      setLocale(locale);
      for (const key of messageKeys(locale)) {
        expect(t(key as never), `${locale}:${key}`).not.toBe('');
      }
    }
  });

  it('English messages contain no Hangul', () => {
    setLocale('en');
    const hangul = messageKeys('en').filter((k) => /[가-힣]/.test(t(k as never)));
    expect(hangul).toEqual([]);
  });

  it('English menu labels contain no Hangul', () => {
    expect(Object.entries(MENU_LABELS_EN).filter(([, en]) => /[가-힣]/.test(en))).toEqual([]);
  });

  it('switches locale', () => {
    setLocale('en');
    expect(getLocale()).toBe('en');
    setLocale('ko');
    expect(getLocale()).toBe('ko');
  });
});

describe('menu labels keep Korean ids for shortcuts', () => {
  it('menuLabel only changes the display text', () => {
    const anyKo = Object.keys(MENU_LABELS_EN)[0];
    if (!anyKo) return;
    setLocale('ko');
    expect(menuLabel(anyKo)).toBe(anyKo);
    setLocale('en');
    expect(menuLabel(anyKo)).toBe(MENU_LABELS_EN[anyKo]);
  });

  it('a Korean-keyed keyBinding still applies in the English UI', () => {
    setLocale('en');
    const keyBinding = { [helpGuideCommandId('quick-start')]: 'Ctrl+Shift+F1' };
    expect(effectiveAccelerator(helpGuideCommandId('quick-start'), 'F1', keyBinding)).toBe('Ctrl+Shift+F1');
  });

  it('help guide command ids are the Korean titles regardless of locale', () => {
    setLocale('en');
    expect(helpGuideCommandId('quick-start')).toBe('빠른 시작 가이드');
  });
});

describe('built-in documents', () => {
  it('each guide and the sample exist in both languages and differ', () => {
    for (const id of HELP_GUIDE_ORDER) {
      const ko = getHelpGuide(id, 'ko');
      const en = getHelpGuide(id, 'en');
      expect(ko.content.length).toBeGreaterThan(200);
      expect(en.content.length).toBeGreaterThan(200);
      expect(en.content).not.toBe(ko.content);
      expect(en.title).not.toBe(ko.title);
      expect(en.content).not.toMatch(/[가-힣]/);
    }
    expect(getSampleDoc('en')).not.toBe(getSampleDoc('ko'));
  });

  it('defaults to the current UI language', () => {
    setLocale('en');
    expect(getHelpGuide('quick-start').title).toBe('Quick Start Guide');
    expect(getSampleDoc()).toBe(getSampleDoc('en'));
    setLocale('ko');
    expect(getHelpGuide('quick-start').title).toBe('빠른 시작 가이드');
  });
});
