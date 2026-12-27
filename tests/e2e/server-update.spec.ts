import { expect, test } from '@playwright/test';

// The answers are changed on the way: the service worker must not stand between the page and them.
test.use({ serviceWorkers: 'block' });

test('during an update the app is covered, and what was open and typed is still there at the end', async ({ page }) => {
  let updating = false;
  await page.route('**/api/**', async (route) => {
    if (updating && route.request().method() !== 'GET') {
      const error = { code: 'updating', message: 'x', requestId: 'r' };
      const headers = { 'x-app-version': '0.0.0', 'x-app-update': 'running' };
      return route.fulfill({ status: 503, headers, json: { error } });
    }
    const response = await route.fetch();
    const headers = { ...response.headers(), ...(updating ? { 'x-app-update': 'running' } : {}) };
    await route.fulfill({ response, headers });
  });
  await page.goto('/impostazioni/categorie');
  await page.getByRole('button', { name: 'Nuova categoria' }).first().click();
  const name = page.getByRole('dialog').getByRole('textbox').first();
  await name.fill('Friggitorie');

  updating = true;
  await page.keyboard.press('Enter');
  const cover = page.getByRole('dialog', { name: 'Aggiornamento in corso' });
  await expect(cover).toBeVisible();
  const box = (await cover.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.width).toBeGreaterThanOrEqual(view.width - 20);
  expect(box.height).toBeGreaterThanOrEqual(view.height - 1);
  // Nothing that is done here closes it, or the dialog below it.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.mouse.click(20, 20);
  await page.getByRole('button', { name: 'Riprova ora' }).click();
  await expect(cover).toBeVisible();

  updating = false;
  await expect(cover).toBeHidden({ timeout: 15_000 });
  await expect(name).toHaveValue('Friggitorie');
  await name.click();
  await expect(name).toBeFocused();
});
