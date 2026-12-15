import type { PaletteAccent } from './preferences';

/** Swatch colours from the design system (§2): light theme with white text, dark theme with Cioccolato text. */
export const PALETTE: Record<PaletteAccent, { light: string; dark: string }> = {
  arancio: { light: '#C55104', dark: '#E15E02' },
  pomodoro: { light: '#D93733', dark: '#EF4D45' },
  lampone: { light: '#D2367C', dark: '#E74B8E' },
  melanzana: { light: '#9958C5', dark: '#AC6AD8' },
  mirtillo: { light: '#3770DF', dark: '#4882F3' },
  menta: { light: '#098474', dark: '#019785' },
  basilico: { light: '#01873D', dark: '#169B49' },
  pistacchio: { light: '#598101', dark: '#69931A' },
  zafferano: { light: '#9E6B06', dark: '#B67B01' },
  cacao: { light: '#996B51', dark: '#AB7C62' },
};
