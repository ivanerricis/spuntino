import { describe, expect, it } from 'vitest';
import { safeAttribution } from './attribution';

describe('safeAttribution', () => {
  it('keeps text and https links', () => {
    expect(safeAttribution('© OpenStreetMap contributors')).toBe('© OpenStreetMap contributors');
    expect(safeAttribution('© <a href="https://a.example/x" onclick="x()"><b>A</b> &amp; B</a>')).toBe(
      '© <a href="https://a.example/x" target="_blank" rel="noopener noreferrer">A &amp; B</a>',
    );
  });

  it.each([
    ['<a href="javascript:alert(1)">A</a>', 'A'],
    ['<a href="/admin">A</a>', 'A'],
    ['<a>A</a>', 'A'],
    ['<img src=x onerror=alert(1)>A', 'A'],
    ['<h1 style="position:fixed">A</h1>', 'A'],
    ['<script>alert(1)</script><style>a{}</style><!-- x -->A', 'A'],
    ['&lt;b&gt;A', '&lt;b&gt;A'],
  ])('%s becomes %s', (html, text) => {
    expect(safeAttribution(html)).toBe(text);
  });
});
