import { describe, expect, it } from 'vitest';
import { docsUrl } from './docs';

describe('docsUrl', () => {
  it('points to the page in the language of the app', () => {
    expect(docsUrl('it')).toBe('https://ivanerricis.github.io/spuntino/');
    expect(docsUrl('en')).toBe('https://ivanerricis.github.io/spuntino/en/');
    expect(docsUrl('en-GB', 'admin/cloud')).toBe('https://ivanerricis.github.io/spuntino/en/admin/cloud');
  });

  it('links pages that exist in both languages', () => {
    const pages = Object.keys(import.meta.glob('../../../site/**/admin/cloud.md'));
    expect(pages.sort()).toEqual(['../../../site/admin/cloud.md', '../../../site/en/admin/cloud.md']);
  });
});
