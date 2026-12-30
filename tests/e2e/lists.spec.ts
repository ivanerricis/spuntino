import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { ADMIN_STORAGE_STATE, E2E_ADMIN, E2E_BASE_URL } from './e2e-env';
import { settle } from './settle';

/**
 * A shared list between two people, against the real server: invite by link, several places at once, and my
 * opinions shown and then hidden. The owner is the ordinary user, the guest the admin.
 */
const headers = { Origin: E2E_BASE_URL };

async function signedIn(browser: Browser, storageState: string) {
  const context = await browser.newContext({ storageState, baseURL: E2E_BASE_URL });
  return { context, page: await context.newPage() };
}

async function violations(page: Page): Promise<string[]> {
  await settle(page);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  return results.violations.flatMap((v) => v.nodes.map((n) => `${v.id} · ${n.target.join(' ')}`));
}

test('two people share a list', async ({ browser, page }, info) => {
  test.setTimeout(180_000);
  // The projects share the accounts: names of their own.
  const tag = `Cond ${info.project.name} ${Date.now()}`;
  const listName = `${tag} lista`;
  const names = [`${tag} uno`, `${tag} due`, `${tag} tre`];

  const { categories } = (await (await page.request.get('/api/categories')).json()) as {
    categories: { id: string; nameKey: string | null }[];
  };
  const categoryId = categories.find((c) => c.nameKey === 'categories.pizzeria')!.id;
  for (const [i, name] of names.entries()) {
    const res = await page.request.post('/api/places', {
      headers,
      data:
        i === 0
          ? { name, categoryId, status: 'visited', firstVisit: { rating: 4.5, review: `Recensione di ${tag}` } }
          : { name, categoryId, status: 'to_visit' },
    });
    expect(res.status(), await res.text()).toBe(201);
  }

  // The owner makes the list, its opinions hidden, and a link.
  await page.goto('/liste');
  await page.getByRole('button', { name: 'Nuova lista' }).first().click();
  const create = page.getByRole('dialog', { name: 'Nuova lista' });
  await create.getByRole('textbox', { name: 'Nome della lista' }).fill(listName);
  await expect(create.getByRole('switch')).not.toBeChecked();
  await create.getByRole('button', { name: 'Crea la lista' }).click();
  await expect(page.getByRole('heading', { level: 1, name: listName })).toBeVisible();
  const listPath = new URL(page.url()).pathname;

  await page.getByRole('button', { name: 'Invita', exact: true }).click();
  const made = page.waitForResponse((r) => r.url().endsWith('/link') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Crea il link' }).click();
  const { token } = (await (await made).json()) as { token: string };
  await expect(page.getByRole('button', { name: 'Copia il link' })).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page.keyboard.press('Escape');

  // All three at once, from the owner's places.
  await page.getByRole('link', { name: 'Aggiungi luoghi' }).click();
  await page.getByRole('searchbox').fill(tag);
  await expect(page.getByRole('checkbox')).toHaveCount(3);
  await page.getByRole('button', { name: 'Seleziona tutti' }).click();
  await page.getByRole('button', { name: 'Aggiungi 3 luoghi' }).click();
  await expect(page).toHaveURL(listPath);
  for (const name of names) await expect(page.getByRole('link', { name })).toBeVisible();

  // The guest joins from the link: no opinion of the owner to see.
  const guest = await signedIn(browser, ADMIN_STORAGE_STATE);
  await guest.page.goto(`/liste/invito#${token}`);
  await expect(guest.page.getByRole('button', { name: 'Entra nella lista' })).toBeVisible();
  await expect(guest.page.getByRole('switch')).not.toBeChecked();
  expect(await violations(guest.page)).toEqual([]);
  await guest.page.getByRole('button', { name: 'Entra nella lista' }).click();
  await expect(guest.page).toHaveURL(listPath);
  await expect(guest.page.getByRole('link', { name: names[0]! })).toBeVisible();
  await expect(guest.page.getByText('4,5')).toHaveCount(0);

  // Shown: the rating in the list, the review on the place.
  await page.getByRole('button', { name: /^Persone e opinioni/ }).click();
  const shown = page.waitForResponse((r) => r.url().endsWith('/sharing'));
  await page.getByRole('switch', { name: `Mostra le tue opinioni in ${listName}` }).click();
  expect((await shown).ok()).toBe(true);
  await guest.page.reload();
  await expect(guest.page.getByText('4,5').first()).toBeVisible();
  await guest.page.getByRole('link', { name: names[0]! }).click();
  await expect(guest.page.getByText(`Recensione di ${tag}`)).toBeVisible();
  expect(await violations(guest.page)).toEqual([]);

  // Hidden again.
  const hidden = page.waitForResponse((r) => r.url().endsWith('/sharing'));
  await page.getByRole('switch', { name: `Mostra le tue opinioni in ${listName}` }).click();
  expect((await hidden).ok()).toBe(true);
  await guest.page.reload();
  await expect(guest.page.getByText('Nessuna opinione ancora')).toBeVisible();
  await expect(guest.page.getByText(`Recensione di ${tag}`)).toHaveCount(0);
  await guest.context.close();
});

test('an invite by username waits for the other person', async ({ page, browser }, info) => {
  const name = `Invito ${info.project.name} ${Date.now()}`;
  const list = await page.request.post('/api/lists', { headers, data: { name, shareOpinions: false } });
  expect(list.status(), await list.text()).toBe(201);
  const { id } = (await list.json()) as { id: string };
  const invite = await page.request.post(`/api/lists/${id}/invites`, { headers, data: { username: E2E_ADMIN } });
  expect(invite.ok(), await invite.text()).toBe(true);

  const guest = await signedIn(browser, ADMIN_STORAGE_STATE);
  await guest.page.goto('/liste');
  const accept = guest.page.getByRole('button', { name: `Accetta l'invito in ${name}` });
  await expect(accept).toBeVisible();
  expect(await violations(guest.page)).toEqual([]);
  await accept.click();
  await guest.page.getByRole('dialog').getByRole('button', { name: 'Entra nella lista' }).click();
  await expect(guest.page.getByRole('heading', { level: 1, name })).toBeVisible();
  await guest.context.close();
});
