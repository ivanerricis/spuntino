import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  activePreset,
  applyPreferences,
  DEFAULT_PREFERENCES,
  getPreferences,
  parsePreferences,
  resetPreferences,
  resolveTheme,
  setPreferences,
  STORAGE_KEY,
  THEME_BACKGROUND,
  THEME_PRESETS,
  THEMES,
} from './preferences';

const root = document.documentElement;

beforeEach(() => {
  localStorage.clear();
  document.head.innerHTML = '<meta name="color-scheme" content="light dark">';
});
afterEach(() => {
  resetPreferences();
  root.className = '';
});

describe('parsePreferences', () => {
  it('falls back to defaults on missing or corrupted data', () => {
    expect(parsePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(parsePreferences('{not json')).toEqual(DEFAULT_PREFERENCES);
  });
  it('keeps only valid fields (stored data is untrusted)', () => {
    const p = parsePreferences(JSON.stringify({ theme: 'dark', text: 'huge', accent: 'neon', font: 'hyperlegible' }));
    expect(p).toMatchObject({ theme: 'dark', text: 'md', accent: 'arancio', font: 'hyperlegible' });
  });
  it('keeps the list and maps choices of this device, and ignores unknown values', () => {
    const ok = parsePreferences(
      JSON.stringify({ startPage: 'to_visit', sort: 'rating', maps: 'apple', listView: '3' }),
    );
    expect(ok).toMatchObject({ startPage: 'to_visit', sort: 'rating', maps: 'apple', listView: '3' });
    const bad = parsePreferences(JSON.stringify({ startPage: 'admin', sort: 'price', maps: 'bing', listView: '9' }));
    expect(bad).toMatchObject({ startPage: 'places', sort: 'recent', maps: 'google', listView: 'auto' });
  });
  it('keeps a good bottom bar and good card fields, and goes back to the defaults otherwise', () => {
    const ok = parsePreferences(JSON.stringify({ navSecond: 'map', navFourth: 'trash', cardFields: ['city'] }));
    expect(ok).toMatchObject({ navSecond: 'map', navFourth: 'trash', cardFields: ['city'] });
    expect(parsePreferences(JSON.stringify({ cardFields: [] })).cardFields).toEqual([]);
    const bad = parsePreferences(JSON.stringify({ navSecond: 'trash', navFourth: 'trash', cardFields: ['price'] }));
    expect(bad).toMatchObject({ navSecond: 'to_visit', navFourth: 'achievements' });
    expect(bad.cardFields).toEqual(DEFAULT_PREFERENCES.cardFields);
  });
  it('drops a custom accent without its computed shades', () => {
    expect(parsePreferences(JSON.stringify({ accent: 'custom', accentCustom: '#123456' })).accent).toBe('arancio');
  });
});

describe('resolveTheme', () => {
  it('follows the system only when theme is "system"', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
  it('knows which of the other themes are light and which are dark', () => {
    for (const theme of ['crema', 'rosa', 'menta', 'lavanda'] as const) expect(resolveTheme(theme, true)).toBe('light');
    for (const theme of ['blu', 'nero'] as const) expect(resolveTheme(theme, false)).toBe('dark');
  });
});

describe('alternative backgrounds and ready-made themes', () => {
  it('marks the background on <html> and keeps the colour scheme right', () => {
    const meta = () => document.querySelector('meta[name="color-scheme"]')?.getAttribute('content');
    applyPreferences({ ...DEFAULT_PREFERENCES, theme: 'nero' });
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.dataset.theme).toBe('nero');
    expect(meta()).toBe('dark');
    applyPreferences({ ...DEFAULT_PREFERENCES, theme: 'crema' });
    expect(root.classList.contains('dark')).toBe(false);
    expect(root.dataset.theme).toBe('crema');
    expect(meta()).toBe('light');
    applyPreferences({ ...DEFAULT_PREFERENCES, theme: 'light' });
    expect(root.dataset.theme).toBeUndefined();
  });
  it('marks every theme of its own on <html>, and only those', () => {
    for (const theme of THEMES) {
      applyPreferences({ ...DEFAULT_PREFERENCES, theme });
      expect(root.dataset.theme).toBe(['system', 'light', 'dark'].includes(theme) ? undefined : theme);
    }
  });
  it('accepts the new backgrounds from storage', () => {
    expect(parsePreferences(JSON.stringify({ theme: 'nero' })).theme).toBe('nero');
    expect(parsePreferences(JSON.stringify({ theme: 'sepia' })).theme).toBe('system');
  });
  it('finds the preset only while background, colour and shape all match', () => {
    expect(activePreset(DEFAULT_PREFERENCES)?.id).toBe('classico');
    const trattoria = THEME_PRESETS.find((p) => p.id === 'trattoria')!;
    const prefs = {
      ...DEFAULT_PREFERENCES,
      theme: trattoria.theme,
      accent: trattoria.accent,
      rating: trattoria.rating,
    };
    expect(activePreset(prefs)?.id).toBe('trattoria');
    expect(activePreset({ ...prefs, rating: 'star' })).toBeUndefined();
  });
  it('has distinct presets', () => {
    const keys = THEME_PRESETS.map((p) => `${p.theme}/${p.accent}/${p.rating}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('applyPreferences / setPreferences', () => {
  it('writes the data attributes, the dark class and the color-scheme meta', () => {
    applyPreferences({ ...DEFAULT_PREFERENCES, theme: 'dark', text: 'xl', contrast: 'high' });
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.dataset).toMatchObject({ text: 'xl', contrast: 'high', accent: 'arancio' });
    expect(document.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe('dark');
  });
  it('persists changes and computes accessible shades for a custom colour', () => {
    setPreferences({ accentCustom: '#ffff00' });
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    expect(stored).toMatchObject({ accent: 'custom', accentCustom: '#ffff00' });
    expect(stored.customLight).toMatch(/^#[0-9a-f]{6}$/);
    expect(root.style.getPropertyValue('--accent-custom-light')).toBe(stored.customLight);
    expect(getPreferences().accent).toBe('custom');
  });
  it('reset clears storage and inline colours', () => {
    setPreferences({ accentCustom: '#3770df', theme: 'dark' });
    resetPreferences();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(root.style.getPropertyValue('--accent-custom-light')).toBe('');
    expect(getPreferences()).toEqual(DEFAULT_PREFERENCES);
  });

  it('keeps the rating shape, and falls back to stars when the custom image is missing', () => {
    expect(parsePreferences(JSON.stringify({ rating: 'pizza' })).rating).toBe('pizza');
    expect(parsePreferences(JSON.stringify({ rating: 'banana' })).rating).toBe('star');
    expect(parsePreferences(JSON.stringify({ rating: 'custom' })).rating).toBe('star');
    expect(parsePreferences(JSON.stringify({ rating: 'custom', ratingImage: '../etc' })).rating).toBe('star');
    const key = 'a'.repeat(32);
    expect(parsePreferences(JSON.stringify({ rating: 'custom', ratingImage: key }))).toMatchObject({
      rating: 'custom',
      ratingImage: key,
    });
  });
});

describe('colour of the browser bar', () => {
  const html = readFileSync('index.html', 'utf8');
  const metas = () => {
    document.head.innerHTML = html.match(/<meta name="(color-scheme|theme-color)"[^>]*>/g)!.join('');
    return () => [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((m) => m.content);
  };

  it('follows the theme chosen in the app, and the system one only with "system"', () => {
    const colors = metas();
    for (const theme of THEMES) {
      applyPreferences({ ...DEFAULT_PREFERENCES, theme });
      expect(colors()).toEqual(
        theme === 'system'
          ? [THEME_BACKGROUND.light, THEME_BACKGROUND.dark]
          : [THEME_BACKGROUND[theme], THEME_BACKGROUND[theme]],
      );
    }
  });

  it('is the same before first paint (prefs-boot.js)', () => {
    const boot = new Function(readFileSync('public/prefs-boot.js', 'utf8'));
    window.matchMedia ??= (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    for (const theme of THEMES) {
      const colors = metas();
      applyPreferences({ ...DEFAULT_PREFERENCES, theme });
      const expected = colors();
      metas();
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme }));
      boot();
      expect(colors()).toEqual(expected);
    }
  });
});
