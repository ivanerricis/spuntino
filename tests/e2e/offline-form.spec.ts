import { expect, test } from '@playwright/test';

// The service worker would answer in place of page.route.
test.use({ serviceWorkers: 'block' });

test('a refetch that fails keeps the open form and what was typed', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-chromium', 'phones are where the app goes to the background');
  await page.goto('/aggiungi');
  const name = page.getByRole('textbox', { name: 'Nome', exact: true });
  await name.fill(`Rete ballerina ${Date.now().toString(36)}`);
  await page.getByRole('combobox', { name: /Categoria/ }).click();
  await page.getByRole('option', { name: 'Pizzeria' }).click();
  await page.getByRole('button', { name: 'Salva il luogo' }).click();
  await expect(page).toHaveURL(/\/luoghi\/[0-9a-f-]+$/);
  const id = new URL(page.url()).pathname.split('/').pop()!;

  await page.getByRole('link', { name: 'Modifica' }).click();
  await name.fill('Scritto e non ancora salvato');

  const failed: string[] = [];
  for (const path of ['/api/auth/me', `/api/places/${id}`]) {
    await page.route(`**${path}`, (route) => {
      failed.push(path);
      return route.abort();
    });
  }
  // Back to the app two minutes later: the data is stale and is asked again.
  await page.evaluate(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 120_000;
    window.dispatchEvent(new Event('visibilitychange'));
  });
  // Each one is tried twice before it counts as failed.
  await expect.poll(() => failed.length, { timeout: 20_000 }).toBe(4);
  await page.waitForTimeout(300);
  await expect(name).toHaveValue('Scritto e non ancora salvato');
});
