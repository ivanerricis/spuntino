import { expect, test } from '@playwright/test';
import { E2E_BASE_URL } from './e2e-env';
import { settle } from './settle';

// Each test makes its own place with a unique name: the projects run in parallel on one account.
const unique = (what: string, project: string) => `${what} ${project} ${Date.now().toString(36)}`;

test.describe('places', () => {
  test('required fields are marked, and their errors do not move the form', async ({ page }) => {
    await page.goto('/aggiungi');
    const name = page.getByRole('textbox', { name: 'Nome', exact: true });
    await expect(name).toHaveAttribute('aria-required', 'true');
    await expect(page.getByText('I campi con * sono obbligatori.')).toBeVisible();
    await expect(page.getByText('(facoltativo)')).toHaveCount(0);

    const category = page.getByRole('combobox', { name: /Categoria/ });
    const top = () => category.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    const before = await top();
    await page.getByRole('button', { name: 'Salva il luogo' }).click();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(await top()).toBe(before);
  });

  test('add, tick as visited, edit, trash and restore', async ({ page }, info) => {
    const title = unique('Pizzeria E2E', info.project.name);
    await page.goto('/aggiungi');
    await page.getByRole('textbox', { name: 'Nome', exact: true }).fill(title);
    await page.getByRole('combobox', { name: /Categoria/ }).click();
    await page.getByRole('option', { name: 'Pizzeria' }).click();
    await page.getByLabel('Città').fill('Bologna');
    await page.getByRole('button', { name: 'Salva il luogo' }).click();
    await expect(page).toHaveURL(/\/luoghi\/[0-9a-f-]+$/);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();

    // The "spunta": rating is required to mark it visited.
    await page
      .getByRole('button', { name: /Segna .*visitato/ })
      .first()
      .click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('slider').focus();
    await page.keyboard.press('End');
    await dialog.getByRole('button', { name: 'Spunta!' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Visitato', { exact: true }).first()).toBeVisible();

    await page.getByRole('link', { name: 'Modifica' }).click();
    await page.getByLabel('Città').fill('Modena');
    await page.getByRole('button', { name: 'Salva', exact: true }).click();
    await expect(page).toHaveURL(/\/luoghi\/[0-9a-f-]+$/);
    await expect(page.getByText('Modena').first()).toBeVisible();

    await page.getByRole('button', { name: 'Sposta nel cestino' }).click();
    const confirm = page.getByRole('alertdialog');
    if (await confirm.isVisible().catch(() => false)) {
      await confirm.getByRole('button', { name: 'Sposta nel cestino' }).click();
    }
    await page.goto('/cestino');
    const row = page.getByRole('listitem').filter({ hasText: title });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: /Ripristina/ }).click();
    await expect(row).toHaveCount(0);

    await page.goto('/');
    await expect(page.getByText(title).first()).toBeVisible();
  });

  test('the add page has no serious accessibility violations', async ({ page }) => {
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    await page.goto('/aggiungi');
    await expect(page.locator('main h1')).toBeVisible();
    await settle(page);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });

  test('no page scrolls sideways, even with very large text and a long name', async ({ page, request }) => {
    // A long single-word name is the worst case for truncation inside grids and flex rows.
    const categories = (await (await request.get('/api/categories')).json()) as {
      categories: { id: string; nameKey: string | null }[];
    };
    const pizzeria = categories.categories.find((c) => c.nameKey === 'categories.pizzeria')!;
    const created = await request.post('/api/places', {
      headers: { Origin: E2E_BASE_URL },
      data: { name: 'Supercalifragilistichespiralidoso'.repeat(3), categoryId: pizzeria.id, status: 'to_visit' },
    });
    expect(created.status(), await created.text()).toBe(201);
    await page.addInitScript(() => localStorage.setItem('spuntino:prefs', JSON.stringify({ text: 'xl' })));
    for (const path of [
      '/',
      '/da-visitare',
      '/aggiungi',
      '/profilo',
      '/impostazioni',
      '/impostazioni/sicurezza/2fa',
      '/cestino',
    ]) {
      await page.goto(path);
      await expect(page.locator('main h1')).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });
});
