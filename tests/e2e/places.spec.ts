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
    await page.keyboard.press('ArrowLeft'); // half stars: 4.5
    await expect(dialog.getByRole('slider')).toHaveAttribute('aria-valuenow', '4.5');
    await dialog.getByRole('button', { name: 'Spunta!' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Visitato', { exact: true }).first()).toBeVisible();

    await page.getByRole('link', { name: 'Modifica' }).click();
    await page.getByLabel('Città').fill('Modena');
    await page.getByRole('button', { name: 'Salva', exact: true }).click();
    await expect(page).toHaveURL(/\/luoghi\/[0-9a-f-]+$/);
    await expect(page.getByText('Modena').first()).toBeVisible();
    // The pointer rests where "Salva" was, under the toast: Sonner never closes a hovered toast, and on a phone it
    // covers the next button.
    await page.mouse.move(0, 0);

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

  test('the buttons of the visit dialog stay at the bottom after choosing a receipt', async ({ page }, info) => {
    await page.goto('/aggiungi');
    await page.getByRole('textbox', { name: 'Nome', exact: true }).fill(unique('Scontrino', info.project.name));
    await page.getByRole('combobox', { name: /Categoria/ }).click();
    await page.getByRole('option', { name: 'Pizzeria' }).click();
    await page.getByRole('button', { name: 'Salva il luogo' }).click();
    await page
      .getByRole('button', { name: /Segna .*visitato/ })
      .first()
      .click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Aggiungi dettagli' }).click();
    // Coming back from the camera or the file picker, the browser focuses the hidden inputs.
    const inputs = dialog.locator('input[type="file"]');
    await expect(inputs).toHaveCount(2);
    for (const input of await inputs.all()) {
      await input.focus();
      const gap = await dialog.evaluate((el) => {
        const footer = el.querySelector('[data-slot="dialog-footer"]')!;
        return el.getBoundingClientRect().bottom - footer.getBoundingClientRect().bottom;
      });
      expect(gap).toBeLessThanOrEqual(2);
    }
  });

  test('visits: tick with details, add a second visit, see the average and the top 3', async ({ page }, info) => {
    const title = unique('Trattoria Visite', info.project.name);
    await page.goto('/aggiungi');
    await page.getByRole('textbox', { name: 'Nome', exact: true }).fill(title);
    await page.getByRole('combobox', { name: /Categoria/ }).click();
    await page.getByRole('option', { name: 'Pizzeria' }).click();
    await page.getByRole('button', { name: 'Salva il luogo' }).click();
    await expect(page).toHaveURL(/\/luoghi\/[0-9a-f-]+$/);

    // First visit, with details: 3.5 stars (End = 5, then three half steps back), a review and an amount.
    await page
      .getByRole('button', { name: /Segna .*visitato/ })
      .first()
      .click();
    const dialog = page.getByRole('dialog');
    const slider = dialog.getByRole('slider');
    await slider.focus();
    await page.keyboard.press('End');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
    await expect(slider).toHaveAttribute('aria-valuetext', '3,5 stelle');
    await dialog.getByRole('button', { name: 'Aggiungi dettagli' }).click();
    await dialog.getByLabel('Recensione').fill('Gnocco fritto croccante');
    await dialog.getByLabel('Importo speso').fill('23,50');
    await dialog.getByRole('button', { name: 'Spunta!' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Gnocco fritto croccante')).toBeVisible();
    await expect(page.getByText(/Spesa media: 23,50/)).toBeVisible();
    await expect(page.getByText('2 visite')).toHaveCount(0);

    // A second visit from the page of the place: (3.5 + 4) / 2 rounds to 4, the average spend is 26.75.
    await page.getByRole('button', { name: 'Aggiungi visita' }).click();
    await slider.focus();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await dialog.getByRole('button', { name: 'Aggiungi dettagli' }).click();
    await dialog.getByLabel('Importo speso').fill('30');
    // The place is already visited: the button saves one more visit.
    await dialog.getByRole('button', { name: 'Salva la visita' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('2 visite').first()).toBeVisible();
    await expect(page.getByText(/Spesa media: 26,75/)).toBeVisible();
    await expect(page.getByRole('meter', { name: 'Voto' }).first()).toHaveAttribute('aria-valuetext', '4 stelle');
    await expect(page.getByRole('region', { name: 'Le tue visite' }).getByRole('heading', { level: 3 })).toHaveCount(2);

    // Visited twice: the place is in "I tuoi top 3" on the home page.
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'I tuoi top 3' })).toBeVisible();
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
