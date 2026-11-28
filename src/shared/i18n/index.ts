/**
 * @fileoverview Minimal i18n layer shared by Main, Preload and Renderer.
 *
 * Two UI languages are supported: Korean (`ko`) and English (`en`). The language is resolved
 * from the user setting (`conf.user.json` → `language`) or, for `auto`, the OS display
 * language: Korean → `ko`, anything else → `en`.
 *
 * Messages live in `messages/*.ts`; each module exports a `ko` dictionary and an `en`
 * dictionary typed as `Messages<typeof ko>` so a missing English key is a compile error.
 *
 * Menu commands are an exception: their Korean label doubles as the stable command id used
 * by `keyBinding` in `conf.user.json`, so they are translated with {@link menuLabel}
 * (Korean label → English label) instead of message keys. See `menuLabels.ts`.
 */

import * as app from './messages/app';
import * as editor from './messages/editor';
import * as main from './messages/main';
import { MENU_LABELS_EN } from './menuLabels';
import type { LanguageSetting } from '../settings';

export type Locale = 'ko' | 'en';

/** Every message dictionary in Korean (the source language). */
const KO = { ...app.ko, ...editor.ko, ...main.ko };
export type MessageKey = keyof typeof KO;

/** A dictionary with exactly the keys of the Korean source dictionary. */
export type Messages<T> = { [K in keyof T]: string };

const EN: Messages<typeof KO> = { ...app.en, ...editor.en, ...main.en };

const DICTS: Record<Locale, Record<string, string>> = { ko: KO, en: EN };

let current: Locale = 'ko';

/** Maps a BCP 47 tag (`ko-KR`, `en-US`, `ja`) to a supported UI language. */
export function localeFromTag(tag: string | null | undefined): Locale {
  return /^ko\b/i.test(String(tag ?? '').trim()) ? 'ko' : 'en';
}

/** Explicit setting wins; `auto` uses the first preferred OS language (ko → ko, else en). */
export function resolveLocale(setting: LanguageSetting | null | undefined, systemLanguages: readonly string[]): Locale {
  if (setting === 'ko' || setting === 'en') return setting;
  return localeFromTag(systemLanguages.find((l) => Boolean(l)));
}

export function isLocale(value: unknown): value is Locale {
  return value === 'ko' || value === 'en';
}

export function setLocale(locale: Locale): void {
  current = locale;
}

export function getLocale(): Locale {
  return current;
}

/** Translated message; `{name}` placeholders are replaced from `params`. Falls back to Korean, then the key. */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const raw = DICTS[current][key] ?? DICTS.ko[key] ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : m
  );
}

/** True when `key` is a known message key (for keys built at runtime). */
export function hasMessage(key: string): key is MessageKey {
  return Object.prototype.hasOwnProperty.call(KO, key);
}

/**
 * Display label for a menu command whose Korean label is its stable id.
 * Korean UI → the id itself; English UI → the mapped English label (or the id when unmapped).
 */
export function menuLabel(koLabel: string): string {
  if (current === 'ko') return koLabel;
  return MENU_LABELS_EN[koLabel] ?? koLabel;
}

/** All message keys (used by tests to check both dictionaries match). */
export function messageKeys(locale: Locale): string[] {
  return Object.keys(DICTS[locale]);
}
