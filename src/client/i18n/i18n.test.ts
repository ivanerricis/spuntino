import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import it_ from './locales/it.json';
import { detectLocale } from './index';

function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === 'object' && v ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe('i18n', () => {
  it('Italian and English have exactly the same keys', () => {
    expect(keys(en).sort()).toEqual(keys(it_).sort());
  });

  it('detects the locale from storage, then browser, then falls back to Italian', () => {
    expect(detectLocale('en', ['it-IT'])).toBe('en');
    expect(detectLocale(null, ['en-GB', 'it'])).toBe('en');
    expect(detectLocale(null, ['de-DE', 'fr'])).toBe('it');
    expect(detectLocale('xx', [])).toBe('it');
  });
});
