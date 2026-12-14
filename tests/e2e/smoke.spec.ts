import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.describe('Fase 1 — smoke', () => {
  test('home loads, shows the server version and has no console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Benvenuto in Spuntino' })).toBeVisible();
    await expect(page.getByTestId('version')).toContainText(/Versione \d+\.\d+\.\d+/);
    expect(errors).toEqual([]);
  });

  test('a toast appears without any layout shift', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('version')).toContainText('Versione');
    await page.evaluate(() => {
      (window as unknown as { __cls: number }).__cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as (PerformanceEntry & { value: number })[]) {
          (window as unknown as { __cls: number }).__cls += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: false });
    });
    const button = page.getByRole('button', { name: 'Prova una notifica' });
    const before = await page.getByRole('heading', { name: 'Benvenuto in Spuntino' }).boundingBox();
    await button.click();
    await expect(page.getByText('Le notifiche funzionano e non spostano la pagina.')).toBeVisible();
    const after = await page.getByRole('heading', { name: 'Benvenuto in Spuntino' }).boundingBox();
    expect(after).toEqual(before);
    expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBe(0);
  });

  test('switches language to English and remembers it', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Lingua: English/ }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to Spuntino' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Welcome to Spuntino' })).toBeVisible();
  });

  test('applies saved appearance preferences before first paint', async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem('spuntino:prefs', JSON.stringify({ theme: 'dark', accent: 'mirtillo', text: 'xl' })),
    );
    await page.goto('/');
    const html = page.locator('html');
    await expect(html).toHaveClass(/dark/);
    await expect(html).toHaveAttribute('data-accent', 'mirtillo');
    await expect(html).toHaveAttribute('data-text', 'xl');
    // Largest text size must not create horizontal scroll.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });

  test('unknown pages show the 404 view; unknown API paths return JSON 404', async ({ page, request }) => {
    await page.goto('/non-esiste');
    await expect(page.getByRole('heading', { name: 'Pagina non trovata' })).toBeVisible();
    const res = await request.get('/api/non-esiste');
    expect(res.status()).toBe(404);
    expect((await res.json()).error.code).toBe('not_found');
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`no serious accessibility violations (${theme})`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('spuntino:prefs', JSON.stringify({ theme: t })), theme);
      await page.goto('/');
      await expect(page.getByTestId('version')).toContainText('Versione');
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
      const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    });
  }
});
