import { readFile } from 'node:fs/promises';
import { expect, test as base, type Page } from '@playwright/test';
import { E2E_BASE_URL, E2E_PASSWORD, E2E_USER } from './e2e-env';

/**
 * A profile on disk, as on a real phone: in a private one WebKit empties Cache Storage at every page load. It also
 * starts signed out, and this test signs out at the end: the shared session must stay.
 */
const test = base.extend({
  context: async (
    {
      playwright,
      browserName,
      launchOptions,
      channel,
      baseURL,
      locale,
      viewport,
      userAgent,
      deviceScaleFactor,
      isMobile,
      hasTouch,
    },
    use,
    info,
  ) => {
    const context = await playwright[browserName].launchPersistentContext(info.outputPath('profile'), {
      ...launchOptions,
      ...(channel ? { channel } : {}),
      ...(baseURL ? { baseURL } : {}),
      ...(locale ? { locale } : {}),
      ...(userAgent ? { userAgent } : {}),
      ...(deviceScaleFactor ? { deviceScaleFactor } : {}),
      viewport,
      isMobile,
      hasTouch,
    });
    await use(context);
    await context.close();
  },
  page: async ({ context }, use) => {
    await use(context.pages()[0] ?? (await context.newPage()));
  },
});

const copies = (page: Page) => page.evaluate(async () => (await caches.keys()).filter((k) => k === 'spuntino-offline'));

test('"Leggi senza rete": places and photos without a connection, nothing left after "Esci"', async ({
  page,
  context,
}) => {
  // Many page loads, and a browser of its own.
  test.setTimeout(120_000);
  const headers = { Origin: E2E_BASE_URL };
  const login = await page.request.post('/api/auth/login', {
    headers,
    data: { identifier: E2E_USER, password: E2E_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  const { categories } = (await (await page.request.get('/api/categories')).json()) as {
    categories: { id: string; nameKey: string | null }[];
  };
  const name = `Senza rete ${Date.now().toString(36)}`;
  const created = await page.request.post('/api/places', {
    headers,
    data: {
      name,
      categoryId: categories.find((c) => c.nameKey === 'categories.pizzeria')!.id,
      status: 'to_visit',
      notes: 'Bussare due volte',
      phone: '+39 051 555 0123',
    },
  });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const photo = await page.request.post(`/api/places/${id}/photos`, {
    headers,
    multipart: {
      file: {
        name: 'foto.png',
        mimeType: 'image/png',
        buffer: await readFile('tests/e2e/fixtures/rating-icon.png'),
      },
    },
  });
  expect(photo.status()).toBe(201);

  // Off until the user switches it on.
  await page.goto('/impostazioni');
  const option = page.getByRole('switch', { name: 'Leggi senza rete' });
  await expect(option).not.toBeChecked();
  expect(await copies(page)).toEqual([]);
  await option.click();
  await expect(page.getByText(/Pronto: aggiornato oggi alle/)).toBeVisible({ timeout: 20_000 });
  const thumb = `/api/photos/${((await photo.json()) as { id: string }).id}?size=thumb`;
  await expect
    .poll(() => page.evaluate(async (url) => Boolean(await caches.match(url)), thumb), { timeout: 15_000 })
    .toBe(true);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  // The connection goes while the app is open, then the app is opened again without it.
  await context.setOffline(true);
  await expect(page.getByTestId('status-region')).toContainText('Sei offline: puoi solo leggere');
  await expect(page.getByText('Puoi leggere i tuoi luoghi.')).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'I tuoi luoghi' })).toBeVisible();
  await expect(page.getByTestId('status-region')).toContainText('Dati aggiornati oggi alle');
  await page.getByRole('searchbox').fill(name.toUpperCase());
  // The search reaches the address a moment later: a link followed before then would be undone.
  await expect(page).toHaveURL(/q=/);
  await page.getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByText('Bussare due volte')).toBeVisible();
  // The full-size photo is not on the device: the small one is in its place.
  const picture = page.getByRole('region', { name: 'Foto' }).getByRole('img').first();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  const edit = page.getByRole('link', { name: 'Modifica' });
  await expect(edit).toHaveAttribute('aria-disabled', 'true');
  // Not click(): it would wait for the link to be enabled, and the message about the connection may be over it.
  await edit.dispatchEvent('click');
  await expect(page.getByText('Serve la connessione: riprova quando torna.')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/luoghi/${id}$`));
  await page.goto('/aggiungi');
  await expect(page.getByRole('heading', { name: 'Qui serve la connessione' })).toBeVisible();

  // Back: the same page opens by itself.
  await context.setOffline(false);
  await expect(page.getByRole('heading', { name: 'Qui serve la connessione' })).toBeHidden({ timeout: 20_000 });
  await expect(page.getByRole('textbox', { name: 'Nome', exact: true })).toBeVisible();
  await expect(page.getByTestId('status-region')).not.toContainText('Sei offline');

  await page.goto('/profilo');
  await page.getByRole('button', { name: 'Esci', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Accedi' })).toBeVisible();
  await expect.poll(() => copies(page)).toEqual([]);
  await context.setOffline(true);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sei offline' })).toBeVisible();
  await context.setOffline(false);
});
