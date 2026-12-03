import { create } from 'zustand';
import { dictEn } from './en';
import { dictUk } from './uk';

/**
 * Interface languages. Russian is the source language of the code: every
 * visible string is written in Russian and looked up in the dictionary of the
 * chosen language. Ukrainian is the default.
 */

export type Locale = 'uk' | 'ru' | 'en';

export const LOCALES: { id: Locale; label: string }[] = [
  { id: 'uk', label: 'Українська' },
  { id: 'ru', label: 'Русский' },
  { id: 'en', label: 'English' },
];

const KEY = 'zadum.locale';
const DEFAULT: Locale = 'uk';

function load(): Locale {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'uk' || value === 'ru' || value === 'en' ? value : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

export const useLocale = create<{ locale: Locale }>(() => ({ locale: load() }));

export function setLocale(locale: Locale) {
  useLocale.setState({ locale });
  try {
    localStorage.setItem(KEY, locale);
  } catch {
    // Storage blocked: the language lasts until the app closes.
  }
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
}

const DICTS: Record<Locale, Record<string, string>> = { uk: dictUk, ru: {}, en: dictEn };

/**
 * The text of a Russian source string in the current language. `{name}` in
 * the text is replaced with `params.name`. Strings missing from a dictionary
 * fall back to the Russian source, so nothing ever shows as a blank.
 */
export function tr(source: string, params?: Record<string, string | number>): string {
  const { locale } = useLocale.getState();
  let text = locale === 'ru' ? source : (DICTS[locale][source] ?? source);
  if (params) text = text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
  return text;
}

/**
 * A word that changes with a count. `forms` lists the Russian forms — one
 * (1 карточка), few (2 карточки), many (5 карточек) — and the dictionary
 * gives the same three forms for Ukrainian, or two (one|many) for English.
 */
export function trCount(n: number, forms: string): string {
  const { locale } = useLocale.getState();
  const source = forms.split('|');
  const translated = locale === 'ru' ? source : (DICTS[locale][forms]?.split('|') ?? source);
  if (locale === 'en') return n === 1 ? translated[0] : (translated[1] ?? translated[0]);
  const mod10 = n % 10;
  const mod100 = n % 100;
  const index = mod10 === 1 && mod100 !== 11 ? 0 : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 1 : 2;
  return translated[index] ?? translated[translated.length - 1];
}
