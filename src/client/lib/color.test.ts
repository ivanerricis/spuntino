import { describe, expect, it } from 'vitest';
import {
  accessibleAccent,
  CIOCCOLATO,
  contrast,
  DARK_BG,
  hexToLinear,
  linearToHex,
  linearToOklch,
  oklchToLinear,
  WHITE,
} from './color';

describe('colour conversions', () => {
  it('round-trips hex → OKLCH → hex', () => {
    for (const hex of ['#c55104', '#3770df', '#01873d', '#000000', '#ffffff', '#2a1a14']) {
      expect(linearToHex(oklchToLinear(linearToOklch(hexToLinear(hex))))).toBe(hex);
    }
  });
  it('computes WCAG contrast', () => {
    expect(contrast(WHITE, hexToLinear('#000000'))).toBeCloseTo(21, 1);
    expect(contrast(WHITE, hexToLinear('#C55104'))).toBeGreaterThanOrEqual(4.6);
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
    expect(contrast(hexToLinear(light), WHITE)).toBeGreaterThanOrEqual(4.6);
    expect(contrast(hexToLinear(dark), CIOCCOLATO)).toBeGreaterThanOrEqual(4.6);
    expect(contrast(hexToLinear(dark), DARK_BG)).toBeGreaterThanOrEqual(3);
  });
  it('keeps the hue of the chosen colour', () => {
    const hue = (hex: string) => linearToOklch(hexToLinear(hex)).h;
    const { light, dark } = accessibleAccent('#3770df');
    expect(Math.abs(hue(light) - hue('#3770df'))).toBeLessThan(3);
    expect(Math.abs(hue(dark) - hue('#3770df'))).toBeLessThan(3);
  });
  it('stays close to the hand-tuned palette for its own colours', () => {
    // Palette arancio: light #C55104 is the lightest passing shade, so the algorithm lands on (almost) the same colour.
    const { light } = accessibleAccent('#C55104');
    expect(contrast(hexToLinear(light), WHITE)).toBeLessThan(4.75);
  });
  it('rejects invalid input', () => {
    expect(() => accessibleAccent('red')).toThrow();
  });
});
