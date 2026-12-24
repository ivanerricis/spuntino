/** Contrast of the colour tokens (here, not under src/client, because it reads the CSS with Node). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrast, linearToHex, hexToLinear, oklchToLinear, WHITE } from '../src/client/lib/color';

const css = readFileSync(new URL('../src/client/styles/tokens.css', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

/** Body of the first rule with this selector. */
const rule = (selector: string) => {
  const start = css.indexOf(`\n${selector} {`);
  return css.slice(start, css.indexOf('}', start));
};
function token(selector: string, name: string) {
  const m = new RegExp(`--${name}: oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\)`).exec(rule(selector));
  return m ? oklchToLinear({ l: Number(m[1]), c: Number(m[2]), h: Number(m[3]) }) : undefined;
}
/** The colour at `alpha` over a surface, composited in gamma sRGB as browsers do. */
function over(color: ReturnType<typeof hexToLinear>, surface: ReturnType<typeof hexToLinear>, alpha: number) {
  const bytes = (c: ReturnType<typeof hexToLinear>) =>
    linearToHex(c)
      .match(/[\da-f]{2}/g)!
      .map((h) => parseInt(h, 16));
  const under = bytes(surface);
  const mixed = bytes(color).map((v, i) => Math.round(v * alpha + under[i]! * (1 - alpha)));
  return hexToLinear(`#${mixed.map((v) => v.toString(16).padStart(2, '0')).join('')}`);
}

const THEMES = [
  ':root',
  '.dark',
  "[data-theme='crema']",
  "[data-theme='rosa']",
  "[data-theme='menta']",
  "[data-theme='lavanda']",
  ".dark[data-theme='blu']",
  ".dark[data-theme='nero']",
];

describe('red filled buttons', () => {
  const fill = token(':root', 'destructive-fill')!;

  it('is one shade, readable with white text', () => {
    expect(THEMES.slice(1).map((s) => token(s, 'destructive-fill'))).toEqual(THEMES.slice(1).map(() => undefined));
    expect(contrast(fill, WHITE)).toBeGreaterThanOrEqual(4.5);
  });

  // The hover is the same shade at 90%, so the surface behind shows through.
  it.each(THEMES)('stays readable on hover over the surfaces of %s', (selector) => {
    for (const name of ['background', 'card', 'popover']) {
      const surface = token(selector, name)!;
      expect(contrast(over(fill, surface, 0.9), WHITE), name).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('text of every theme', () => {
  it.each(THEMES)('%s: normal and secondary text are readable on every surface', (selector) => {
    // The brown text of the light themes, the cream one of the dark ones.
    const dark = selector.startsWith('.dark');
    const text = token(':root', dark ? 'brand-crema' : 'brand-cioccolato')!;
    const secondary = token(selector, 'muted-foreground') ?? token('.dark', 'muted-foreground')!;
    for (const name of ['background', 'card', 'popover', 'secondary', 'muted']) {
      const surface = token(selector, name)!;
      expect(contrast(text, surface), name).toBeGreaterThanOrEqual(7);
      expect(contrast(secondary, surface), name).toBeGreaterThanOrEqual(4.5);
    }
  });
});
