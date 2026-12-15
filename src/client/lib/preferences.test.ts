import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyPreferences,
  DEFAULT_PREFERENCES,
  getPreferences,
  parsePreferences,
  resetPreferences,
  resolveTheme,
  setPreferences,
  STORAGE_KEY,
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
