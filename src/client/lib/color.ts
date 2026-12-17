/**
 * Free accent colour → two accessible primaries (design system §2), no dependencies.
 * Keeps the user's hue and chroma, and moves only the OKLCH lightness:
 *  - light theme: the LIGHTEST shade with ≥ 5.5:1 against white text;
 *  - dark theme: the DARKEST shade with ≥ 5.5:1 against Cioccolato text and ≥ 3:1 on the dark background.
 * Chroma is reduced only when the shade falls outside the sRGB gamut.
 */
type Rgb = [number, number, number]; // linear sRGB, 0..1
export interface Oklch {
  l: number;
  c: number;
  h: number;
}

export const WHITE: Rgb = [1, 1, 1];
export const CIOCCOLATO = hexToLinear('#2A1A14');
export const DARK_BG = hexToLinear('#1C1410');
/** 5.5:1, above the 4.5 AA floor: at the bare minimum the label on a filled button looked washed out. */
export const MIN_TEXT_CONTRAST = 5.5;
export const MIN_SURFACE_CONTRAST = 3;

function toLinear(v: number) {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}
function toGamma(v: number) {
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
}

export function isHexColor(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value);
}

export function hexToLinear(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [toLinear(((n >> 16) & 255) / 255), toLinear(((n >> 8) & 255) / 255), toLinear((n & 255) / 255)];
}

export function linearToHex(rgb: Rgb): string {
  return (
    '#' +
    rgb
      .map((v) =>
        Math.round(Math.min(1, Math.max(0, toGamma(v))) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

export function linearToOklch([r, g, b]: Rgb): Oklch {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

export function oklchToLinear({ l: L, c, h }: Oklch): Rgb {
  const A = c * Math.cos((h * Math.PI) / 180);
  const B = c * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (rgb: Rgb) => rgb.every((v) => v >= -1e-6 && v <= 1 + 1e-6);

/** Same lightness and hue, chroma reduced by bisection until the colour fits sRGB. */
function fitGamut(color: Oklch): Rgb {
  if (inGamut(oklchToLinear(color))) return oklchToLinear(color);
  let lo = 0;
  let hi = color.c;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(oklchToLinear({ ...color, c: mid }))) lo = mid;
    else hi = mid;
  }
  return oklchToLinear({ ...color, c: lo }).map((v) => Math.min(1, Math.max(0, v))) as Rgb;
}

const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Bisection on lightness (`ok` must be monotonic in L), then steps inwards until the
 * colour still passes after rounding to an 8-bit hex value.
 */
function searchLightness(base: Oklch, ok: (rgb: Rgb) => boolean, wantMax: boolean): string {
  let pass = wantMax ? 0 : 1;
  let fail = wantMax ? 1 : 0;
  for (let i = 0; i < 30; i++) {
    const mid = (pass + fail) / 2;
    if (ok(fitGamut({ ...base, l: mid }))) pass = mid;
    else fail = mid;
  }
  let hex = linearToHex(fitGamut({ ...base, l: pass }));
  for (let step = 0; step < 100 && !ok(hexToLinear(hex)); step++) {
    pass += wantMax ? -0.002 : 0.002;
    hex = linearToHex(fitGamut({ ...base, l: pass }));
  }
  return hex;
}

export interface AccessibleAccent {
  light: string;
  dark: string;
}

/** Computes the light- and dark-theme primaries for a user-chosen hex colour. */
export function accessibleAccent(hex: string): AccessibleAccent {
  if (!isHexColor(hex)) throw new Error('Invalid hex colour');
  const base = linearToOklch(hexToLinear(hex));
  const light = searchLightness(base, (rgb) => contrast(rgb, WHITE) >= MIN_TEXT_CONTRAST, true);
  const dark = searchLightness(
    base,
    (rgb) => contrast(rgb, CIOCCOLATO) >= MIN_TEXT_CONTRAST && contrast(rgb, DARK_BG) >= MIN_SURFACE_CONTRAST,
    false,
  );
  return { light, dark };
}
