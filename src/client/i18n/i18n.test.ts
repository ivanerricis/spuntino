import { describe, expect, it } from 'vitest';
import adminEn from './locales/admin.en.json';
import adminIt from './locales/admin.it.json';
import en from './locales/en.json';
import it_ from './locales/it.json';
import listsEn from './locales/lists.en.json';
import listsIt from './locales/lists.it.json';
import placesEn from './locales/places.en.json';
import placesIt from './locales/places.it.json';
import shellEn from './locales/shell.en.json';
import shellIt from './locales/shell.it.json';
import { BUILTIN_CATEGORY_NAMES } from '@shared/categories';
import { detectLocale, resources } from './index';

function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === 'object' && v ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe('i18n', () => {
  it('Italian and English have exactly the same keys', () => {
    expect(keys(en).sort()).toEqual(keys(it_).sort());
    expect(keys(adminEn).sort()).toEqual(keys(adminIt).sort());
    expect(keys(shellEn).sort()).toEqual(keys(shellIt).sort());
    expect(keys(placesEn).sort()).toEqual(keys(placesIt).sort());
    expect(keys(listsEn).sort()).toEqual(keys(listsIt).sort());
  });

  it('every key written literally in the code exists in both languages', () => {
    // Catches a toast or label showing a raw key such as "places.form.created".
    const sources = import.meta.glob<string>(['/src/client/**/*.{ts,tsx}', '/src/shared/**/*.ts', '!**/*.test.*'], {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    // Every section there is, so a new one is checked from its first day.
    const sections = new Set(Object.keys(resources.it.translation));
    const used = new Set<string>();
    for (const source of Object.values(sources)) {
      for (const m of source.matchAll(/['"`]([a-zA-Z]+(?:\.[a-zA-Z0-9_]+)+)['"`]/g)) {
        if (sections.has(m[1]!.split('.')[0]!) && !/\.(tsx?|json|svg|png|css|js)$/.test(m[1]!)) used.add(m[1]!);
      }
    }
    expect(used.size).toBeGreaterThan(100);
    for (const lang of ['it', 'en'] as const) {
      const all = new Set(keys(resources[lang].translation));
      // The error codes of the API look like keys (auth.token_expired): lib/auth.ts takes their texts from auth.errors.
      const has = (k: string) =>
        all.has(k) ||
        all.has(k.replace(/^auth\./, 'auth.errors.')) ||
        all.has(`${k}_one`) ||
        [...all].some((x) => x.startsWith(`${k}.`));
      expect(
        [...used].filter((k) => !has(k)),
        lang,
      ).toEqual([]);
    }
  });

  it('shell files never overwrite top-level keys of the main files', () => {
    for (const k of Object.keys(shellIt)) expect(Object.keys(it_)).not.toContain(k);
    expect(Object.keys(resources.it.translation)).toEqual(expect.arrayContaining(Object.keys(shellIt)));
  });

  it('detects the locale from storage, then browser, then falls back to Italian', () => {
    expect(detectLocale('en', ['it-IT'])).toBe('en');
    expect(detectLocale(null, ['en-GB', 'it'])).toBe('en');
    expect(detectLocale(null, ['de-DE', 'fr'])).toBe('it');
    expect(detectLocale('xx', [])).toBe('it');
  });
});

it('the server names the built-in categories as the app does', () => {
  const app = (names: Record<string, unknown>) =>
    Object.fromEntries(Object.keys(BUILTIN_CATEGORY_NAMES).map((key) => [key, names[key.replace('categories.', '')]]));
  const server = (locale: 'it' | 'en') =>
    Object.fromEntries(Object.entries(BUILTIN_CATEGORY_NAMES).map(([key, names]) => [key, names![locale]]));
  expect(server('it')).toEqual(app(placesIt.categories));
  expect(server('en')).toEqual(app(placesEn.categories));
});
