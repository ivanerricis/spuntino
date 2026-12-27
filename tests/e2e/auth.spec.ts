import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { E2E_PASSWORD, E2E_USER } from './e2e-env';
import { settle } from './settle';

// These tests start signed out: they must never touch the shared session in storageState.
test.use({ storageState: { cookies: [], origins: [] } });

test.describe('sign in', () => {
  test('any URL shows the login screen when signed out', async ({ page }) => {
    await page.goto('/impostazioni/sicurezza');
    await expect(page.getByRole('heading', { name: 'Bentornato!' })).toBeVisible();
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByLabel('Nome utente o email')).toHaveAttribute('autocomplete', 'username');
    await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('autocomplete', 'current-password');
  });

  test('wrong password: message in place, the button does not move', async ({ page, browserName }, info) => {
    // One failure per run (desktop only): the per-IP limit is 5 in 10 minutes.
    test.skip(info.project.name !== 'desktop-chromium', 'runs once');
    void browserName;
    await page.goto('/');
    const button = page.getByRole('button', { name: 'Accedi' });
    const before = await button.boundingBox();
    await page.getByLabel('Nome utente o email').fill(E2E_USER);
    await page.getByLabel('Password', { exact: true }).fill('non-e-la-password');
    await button.click();
    await expect(page.getByRole('alert')).toHaveText('Nome utente o password non corretti.');
    expect(await button.boundingBox()).toEqual(before);
  });

  test('signs in, lands where it was going, and signs out', async ({ page }) => {
    await page.goto('/impostazioni');
    await page.getByLabel('Nome utente o email').fill(E2E_USER);
    await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Accedi' }).click();
    await expect(page.getByRole('heading', { name: 'Impostazioni', level: 1 })).toBeVisible();
    await page.goto('/profilo');
    await page.getByRole('button', { name: 'Esci' }).click();
    await expect(page.getByRole('heading', { name: 'Bentornato!' })).toBeVisible();
    // The session is really gone on the server too.
    expect((await page.request.get('/api/auth/me')).status()).toBe(401);
  });

  test('the language can be changed before signing in and is remembered on this device', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('radio', { name: /English/ }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back!' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Welcome back!' })).toBeVisible();
  });

  test('the login screen has no serious accessibility violations', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Bentornato!' })).toBeVisible();
    await settle(page);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });
});

test.describe('security page', () => {
  test.use({ storageState: 'tests/e2e/.auth/user.json' });

  test('the side menu opens each section: 2FA, password, devices', async ({ page }) => {
    await page.goto('/impostazioni/sicurezza');
    await expect(page).toHaveURL(/\/impostazioni\/sicurezza\/2fa$/);
    await expect(page.getByText('Non attiva')).toBeVisible();

    const menu = page.getByRole('navigation', { name: 'Sezioni della sicurezza' });
    await menu.getByRole('link', { name: 'Dispositivi' }).click();
    await expect(page.getByText('Questo dispositivo')).toBeVisible();

    await menu.getByRole('link', { name: 'Password' }).click();
    await page.getByLabel('Nuova password', { exact: true }).fill('corta');
    await expect(page.getByText('avere almeno 12 caratteri (ora 5)')).toBeVisible();
    await page.getByLabel('Nuova password', { exact: true }).fill(`lunga abbastanza ${E2E_USER}`);
    await expect(page.getByRole('listitem').filter({ hasText: 'non contenere il tuo nome utente' })).toContainText(
      'non ancora',
    );
  });
});
