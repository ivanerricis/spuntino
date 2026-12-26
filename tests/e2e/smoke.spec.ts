import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E_BASE_URL } from './e2e-env';
import { settle } from './settle';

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

  test('the rating shape can be changed, or replaced by an image of your own', async ({ page }, info) => {
    await page.goto('/impostazioni/aspetto');
    const html = page.locator('html');
    const shapes = page.getByRole('radiogroup', { name: 'Forma del voto' });
    for (const [name, value] of [
      ['Pizze', 'pizza'],
      ['Cuori', 'heart'],
      ['Forchette', 'fork'],
      ['Fiammelle', 'fire'],
    ] as const) {
      await shapes.getByRole('radio', { name }).click();
      await expect(html).toHaveAttribute('data-rating', value);
    }
    await page.reload();
    await expect(html).toHaveAttribute('data-rating', 'fire');

    // Desktop only: one account, and the image is stored on the server.
    if (info.project.name !== 'desktop-chromium') return;
    await page.getByLabel(/Carica un'immagine|Cambia immagine/).setInputFiles('tests/e2e/fixtures/rating-icon.png');
    await expect(page.getByText('Immagine del voto salvata.')).toBeVisible();
    await expect(html).toHaveAttribute('data-rating', 'custom');
    const image = await page.evaluate(() => document.documentElement.style.getPropertyValue('--rating-image'));
    expect(image).toMatch(/^url\("\/api\/profile\/rating-image\?v=[0-9a-f]{32}"\)$/);
    const res = await page.request.get(image.slice(5, -2));
    expect(res.headers()['content-type']).toBe('image/webp');
    await page.screenshot({ path: info.outputPath('rating-custom.png'), fullPage: true });

    await page.getByRole('button', { name: 'Rimuovi immagine' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Rimuovi immagine' }).click();
    await expect(html).toHaveAttribute('data-rating', 'star');
    await shapes.getByRole('radio', { name: 'Stelle' }).click();
  });

  test('a ready-made theme sets background, colour and shape, also before first paint', async ({ page }) => {
    await page.goto('/impostazioni/aspetto');
    const html = page.locator('html');
    const presets = page.getByRole('radiogroup', { name: 'Temi pronti' });
    await presets.getByRole('radio', { name: 'Notte', exact: true }).click();
    await expect(presets.getByRole('radio', { name: 'Notte', exact: true })).toHaveAttribute('aria-checked', 'true');
    await expect(html).toHaveClass(/dark/);
    await expect(html).toHaveAttribute('data-theme', 'nero');
    await expect(html).toHaveAttribute('data-accent', 'zafferano');
    await expect(html).toHaveAttribute('data-rating', 'fire');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toMatch(
      /^(rgb\(0, 0, 0\)|oklch\(0 0 0\))$/,
    );
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'nero');
    await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'dark');

    await presets.getByRole('radio', { name: 'Trattoria' }).click();
    await expect(html).not.toHaveClass(/dark/);
    await expect(html).toHaveAttribute('data-theme', 'crema');

    await presets.getByRole('radio', { name: 'Zucchero filato' }).click();
    await expect(html).toHaveAttribute('data-theme', 'rosa');
    await expect(html).toHaveAttribute('data-accent', 'confetto');
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'rosa');
    await expect(html).toHaveAttribute('data-accent', 'confetto');
    await presets.getByRole('radio', { name: 'Fragola' }).click();
    await expect(html).not.toHaveAttribute('data-theme');
    await expect(html).toHaveAttribute('data-accent', 'fragola');
    await expect(html).toHaveAttribute('data-rating', 'heart');
    await presets.getByRole('radio', { name: 'Trattoria' }).click();
    await page.getByRole('button', { name: 'Ripristina predefinite' }).click();
    await expect(html).not.toHaveAttribute('data-theme');
  });

  test('a custom colour is corrected to a readable shade', async ({ page }) => {
    await page.goto('/impostazioni/aspetto');
    // The radio is a button for the keyboard; the native colour input lies on top of it.
    await page.locator('input[type="color"]').fill('#ffff00');
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-accent', 'custom');
    const light = await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent-custom-light'));
    expect(light).toMatch(/^#[0-9a-f]{6}$/);
    expect(light).not.toBe('#ffff00');
  });

  test('restoring defaults shows a toast without any layout shift', async ({ page, hasTouch }) => {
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
    // With a finger the toast is swiped away: the button is there only for screen readers and keyboards.
    const toast = page.getByRole('listitem').filter({ hasText: 'Aspetto ripristinato.' });
    await expect(toast.getByRole('button', { name: 'Close toast' })).toHaveCSS('opacity', hasTouch ? '0' : '1');
    expect(await top()).toBe(before);
    expect(await cls()).toBe(0);
  });

  test('a choice made on one device reaches another one of the same account', async ({ page, browser }) => {
    const { cookies } = await page.context().storageState();
    const device = async () => {
      const context = await browser.newContext({ storageState: { cookies, origins: [] }, baseURL: E2E_BASE_URL });
      return { context, page: await context.newPage() };
    };
    const first = await device();
    await first.page.goto('/impostazioni/aspetto');
    const saved = first.page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/profile/preferences') &&
        r.status() === 204 &&
        Boolean(r.request().postData()?.includes('"nero"')),
    );
    await first.page.getByRole('radio', { name: 'Notte', exact: true }).click();
    await saved;
    await first.context.close();
    const second = await device();
    await second.page.goto('/');
    await expect(second.page.locator('html')).toHaveAttribute('data-theme', 'nero');
    await second.context.close();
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
        await settle(page);
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
        expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
      });
    }
  }
});
