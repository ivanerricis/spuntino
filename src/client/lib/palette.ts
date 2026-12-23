import type { PaletteAccent } from './preferences';

/** Swatch colours from the design system (§2): `light` is also the fill of buttons (white text) in both themes. */
export const PALETTE: Record<PaletteAccent, { light: string; dark: string }> = {
  arancio: { light: '#B14700', dark: '#E97236' },
  pomodoro: { light: '#CA2626', dark: '#FF5E54' },
  lampone: { light: '#C2246F', dark: '#F85B9C' },
  melanzana: { light: '#8C4BB7', dark: '#B978E8' },
  mirtillo: { light: '#2B63D1', dark: '#5992FF' },
  menta: { light: '#007667', dark: '#3DA493' },
  basilico: { light: '#007936', dark: '#3AA85C' },
  pistacchio: { light: '#4F7300', dark: '#77A134' },
  zafferano: { light: '#8E5F00', dark: '#C08B37' },
  fragola: { light: '#D20036', dark: '#FF5C67' },
  confetto: { light: '#C60191', dark: '#FB4FBF' },
  cacao: { light: '#8B5E44', dark: '#BA8A6F' },
};
