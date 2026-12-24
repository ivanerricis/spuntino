import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// jsdom does not evaluate media queries: the two rules are compared as written.
const css = readFileSync('src/client/styles/tokens.css', 'utf8').replace(/\r/g, '');
const declarations = (from: string) => {
  const body = from.slice(from.indexOf('*::after'));
  return body
    .slice(body.indexOf('{') + 1, body.indexOf('}'))
    .replace(/\s+/g, ' ')
    .trim();
};

describe('reduced motion', () => {
  it('asked by the system stops what the choice in the app stops', () => {
    const app = declarations(css.slice(css.indexOf("[data-motion='reduce'] *,")));
    const media = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    const system = declarations(media.slice(0, media.indexOf("[data-motion='reduce']")));
    expect(app).toContain('animation: none !important');
    expect(system).toBe(app);
  });
});
