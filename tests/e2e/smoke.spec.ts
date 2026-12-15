import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function trackLayoutShift(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { __cls: number }).__cls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number })[]) {
        (window as unknown as { __cls: number }).__cls += entry.value;
      }
    }).observe({ type: 'layout-shift', buffered: false });
  });
  return () => page.evaluate(() => (window as unknown as { __cls: number }).__cls);
}

test.describe('shell & appearance', () => {
  test('places page loads with navigation and no console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'I tuoi luoghi' })).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Navigazione principale' }).filter({ visible: true });
    await expect(nav.getByRole('link', { name: 'Luoghi' })).toHaveAttribute('aria-current', 'page');
    expect(errors).toEqual([]);
  });

  test('navigates between pages and shows the server version in Settings', async ({ page, isMobile }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Navigazione principale' }).filter({ visible: true });
    await nav.getByRole('link', { name: 'Profilo' }).click();
    await expect(page.getByRole('heading', { name: 'Profilo', level: 1 })).toBeVisible();
    if (isMobile) await page.getByRole('link', { name: 'Impostazioni' }).click();
    else await nav.getByRole('link', { name: 'Impostazioni' }).click();
    await expect(page.getByTestId('version')).toContainText(/Versione \d+\.\d+\.\d+/);
  });

  test('appearance controls apply immediately and persist after reload', async ({ page }) => {
    await page.goto('/impostazioni/aspetto');
    const html = page.locator('html');
    await page.getByRole('radio', { name: 'Scuro' }).click();
    await expect(html).toHaveClass(/dark/);
    await page.getByRole('radio', { name: 'Mirtillo' }).click();
    await expect(html).toHaveAttribute('data-accent', 'mirtillo');
    await page.getByRole('radio', { name: 'Molto grande' }).click();
    await expect(html).toHaveAttribute('data-text', 'xl');
    await page.getByRole('switch', { name: /Alto contrasto/ }).click();
    await expect(html).toHaveAttribute('data-contrast', 'high');
    await page.reload();
    await expect(html).toHaveClass(/dark/);
    await expect(html).toHaveAttribute('data-accent', 'mirtillo');
    await expect(html).toHaveAttribute('data-text', 'xl');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });

  test('a custom colour is corrected to a readable shade', async ({ page }) => {
    await page.goto('/impostazioni/aspetto');
    await page.getByLabel('Scegli un colore personalizzato').fill('#ffff00');
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-accent', 'custom');
    const light = await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent-custom-light'));
    expect(light).toMatch(/^#[0-9a-f]{6}$/);
    expect(light).not.toBe('#ffff00');
  });

  test('restoring defaults shows a toast without any layout shift', async ({ page }) => {
    await page.goto('/impostazioni/aspetto');
    const heading = page.getByRole('heading', { name: 'Aspetto', level: 1 });
    await expect(heading).toBeVisible();
    const reset = page.getByRole('button', { name: 'Ripristina predefinite' });
    await reset.scrollIntoViewIfNeeded();
    const cls = await trackLayoutShift(page);
    // Position in the document (not the viewport), so scrolling cannot hide a real shift.
    const top = () => heading.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    const before = await top();
    await reset.click();
    await expect(page.getByText('Aspetto ripristinato.')).toBeVisible();
    expect(await top()).toBe(before);
    expect(await cls()).toBe(0);
  });

  test('applies saved preferences before first paint', async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem('spuntino:prefs', JSON.stringify({ theme: 'dark', accent: 'mirtillo', text: 'xl' })),
    );
    await page.goto('/');
    const html = page.locator('html');
    await expect(html).toHaveClass(/dark/);
    await expect(html).toHaveAttribute('data-accent', 'mirtillo');
    await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'dark');
  });

  test('unknown pages show the 404 view; unknown API paths return JSON 404', async ({ page, request }) => {
    await page.goto('/non-esiste');
    await expect(page.getByRole('heading', { name: 'Pagina non trovata' })).toBeVisible();
    const res = await request.get('/api/non-esiste');
    expect(res.status()).toBe(404);
    expect((await res.json()).error.code).toBe('not_found');
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const path of ['/', '/impostazioni/aspetto', '/impostazioni/sicurezza']) {
      test(`no serious accessibility violations (${theme}, ${path})`, async ({ page }) => {
        await page.addInitScript((t) => localStorage.setItem('spuntino:prefs', JSON.stringify({ theme: t })), theme);
        await page.goto(path);
        await expect(page.locator('main h1')).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
        expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
      });
    }
  }
});
