import { expect, test } from '@playwright/test';

test.describe('installable PWA', () => {
  test('manifest with relative paths and its icons, never cached for long', async ({ request }) => {
    const res = await request.get('/manifest.webmanifest');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('application/manifest+json');
    expect(res.headers()['cache-control']).toBe('no-cache');
    const manifest = (await res.json()) as {
      id: string;
      start_url: string;
      scope: string;
      display: string;
      icons: { src: string; sizes: string; purpose?: string }[];
    };
    // No domain anywhere: the same build works behind any address.
    expect(manifest).toMatchObject({ id: '/', start_url: '/', scope: '/', display: 'standalone' });
    expect(JSON.stringify(manifest)).not.toMatch(/https?:\/\//);
    expect(manifest.icons.map((i) => `${i.sizes}${i.purpose ? ` ${i.purpose}` : ''}`)).toEqual([
      '192x192',
      '512x512',
      '512x512 maskable',
    ]);
    for (const icon of manifest.icons) expect((await request.get(icon.src)).status()).toBe(200);
    const sw = await request.get('/sw.js');
    expect(sw.status()).toBe(200);
    expect(sw.headers()['cache-control']).toBe('no-cache');
  });

  test('page loads ask the server, so their headers are never the ones of the installation', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    const sentAt = async () => Date.parse((await (await page.reload())!.allHeaders())['date']!);
    const first = await sentAt();
    await page.waitForTimeout(1500);
    expect(await sentAt()).toBeGreaterThan(first);
  });

  test('opens offline from the service worker and says so, then recovers', async ({ page, context }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'I tuoi luoghi' })).toBeVisible();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload(); // now controlled by the service worker
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    // Offline while using the app: a notice in the status region, the page stays.
    await context.setOffline(true);
    await expect(page.getByTestId('status-region')).toContainText('Sei offline');

    // Cold start offline: the app shell opens from the cache, the data needs the server.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Sei offline' })).toBeVisible();

    // Back online: it retries on its own.
    await context.setOffline(false);
    await expect(page.getByRole('heading', { name: 'I tuoi luoghi' })).toBeVisible();
    await expect(page.getByTestId('status-region')).not.toContainText('Sei offline');
  });
});
