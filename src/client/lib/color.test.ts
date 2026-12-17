import { describe, expect, it } from 'vitest';
import {
  accessibleAccent,
  CIOCCOLATO,
  contrast,
  DARK_BG,
  hexToLinear,
  linearToHex,
  linearToOklch,
  MIN_TEXT_CONTRAST,
  oklchToLinear,
  WHITE,
} from './color';
import { PALETTE } from './palette';

describe('colour conversions', () => {
  it('round-trips hex → OKLCH → hex', () => {
    for (const hex of ['#c55104', '#3770df', '#01873d', '#000000', '#ffffff', '#2a1a14']) {
      expect(linearToHex(oklchToLinear(linearToOklch(hexToLinear(hex))))).toBe(hex);
    }
  });
  it('computes WCAG contrast', () => {
    expect(contrast(WHITE, hexToLinear('#000000'))).toBeCloseTo(21, 1);
    expect(contrast(WHITE, hexToLinear('#B14700'))).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });
});

describe('accessibleAccent', () => {
  const samples = [
    '#ff0000',
    '#ffff00',
    '#00ffff',
    '#0000ff',
    '#ff00ff',
    '#7fff00',
    '#ffffff',
    '#000000',
    '#e8571f',
    '#123456',
  ];
  it.each(samples)('%s meets the contrast rules in both themes', (hex) => {
    const { light, dark } = accessibleAccent(hex);
    expect(contrast(hexToLinear(light), WHITE)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(contrast(hexToLinear(dark), CIOCCOLATO)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(contrast(hexToLinear(dark), DARK_BG)).toBeGreaterThanOrEqual(3);
  });
  it('keeps the hue of the chosen colour', () => {
    const hue = (hex: string) => linearToOklch(hexToLinear(hex)).h;
    const { light, dark } = accessibleAccent('#3770df');
    expect(Math.abs(hue(light) - hue('#3770df'))).toBeLessThan(3);
    expect(Math.abs(hue(dark) - hue('#3770df'))).toBeLessThan(3);
  });
  it('stays close to the hand-tuned palette for its own colours', () => {
    // Palette arancio: light #B14700 is the lightest passing shade, so the algorithm lands on (almost) the same colour.
    const { light } = accessibleAccent('#B14700');
    expect(contrast(hexToLinear(light), WHITE)).toBeLessThan(5.65);
  });
  it.each(Object.entries(PALETTE))('palette %s meets the contrast rules in both themes', (_name, { light, dark }) => {
    expect(contrast(hexToLinear(light), WHITE)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(contrast(hexToLinear(dark), CIOCCOLATO)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(contrast(hexToLinear(dark), DARK_BG)).toBeGreaterThanOrEqual(3);
  });
  it('rejects invalid input', () => {
    expect(() => accessibleAccent('red')).toThrow();
  });
});
