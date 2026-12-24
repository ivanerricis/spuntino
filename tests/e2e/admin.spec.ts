import { randomBytes } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STORAGE_STATE, E2E_BASE_URL } from './e2e-env';
import { settle } from './settle';

const uniqueName = (prefix: string) => `${prefix}${randomBytes(4).toString('hex')}`;
const NEW_PASSWORD = 'una pizza fritta al volo';

async function seriousViolations(page: Page) {
  await settle(page);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test.describe('administration (admin)', () => {
  test.use({ storageState: ADMIN_STORAGE_STATE });

  test('settings show the Amministrazione group and the overview numbers', async ({ page }) => {
    await page.goto('/impostazioni');
    const group = page.getByRole('region', { name: 'Amministrazione' });
    await expect(group.getByRole('link', { name: /^Utenti/ })).toBeVisible();
    await expect(group.getByRole('link', { name: /Categorie comuni/ })).toBeVisible();
    await group.getByRole('link', { name: /Riepilogo/ }).click();
    await expect(page.getByRole('heading', { name: 'Riepilogo', level: 1 })).toBeVisible();
    await expect(page.getByText('Utenti attivi', { exact: true })).toBeVisible();
    await expect(page.getByText('Accessi falliti', { exact: true })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('creates a user, shows the password once, then disables, resets and deletes it', async ({ page }) => {
    const username = uniqueName('e2e.nuovo');
    await page.goto('/impostazioni/amministrazione/utenti');
    await page.getByRole('button', { name: 'Nuovo utente' }).click();
    const create = page.getByRole('dialog', { name: 'Nuovo utente' });
    await create.getByRole('textbox', { name: 'Nome utente' }).fill(username);
    await create.getByRole('button', { name: 'Crea utente' }).click();

    const shown = page.getByRole('dialog', { name: `Password temporanea di ${username}` });
    await expect(shown.getByTestId('temporary-password')).toHaveText(/^[a-z0-9]{5}(-[a-z0-9]{5}){3}$/);
    await expect(shown.getByRole('button', { name: 'Copia' })).toBeVisible();
    // A tap outside must not lose the password.
    await page.mouse.click(5, 5);
    await expect(shown).toBeVisible();
    await shown.getByRole('button', { name: "Fatto, l'ho salvata" }).click();
    await expect(shown).toBeHidden();

    await page.getByRole('searchbox', { name: 'Cerca utenti' }).fill(username);
    await page.getByRole('link', { name: new RegExp(username) }).click();
    await expect(page.getByRole('heading', { name: username, level: 1 })).toBeVisible();
    await expect(page.getByText('Password temporanea', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Disattiva' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Disattiva' }).click();
    await expect(page.getByText('Disattivato', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Riattiva' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Riattiva' }).click();
    await expect(page.getByText('Disattivato', { exact: true })).toBeHidden();

    await page.getByRole('button', { name: 'Reimposta password' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Reimposta password' }).click();
    const again = page.getByRole('dialog', { name: `Password temporanea di ${username}` });
    await expect(again.getByTestId('temporary-password')).toBeVisible();
    await again.getByRole('button', { name: "Fatto, l'ho salvata" }).click();

    await page.getByRole('button', { name: 'Elimina account' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Elimina account' }).click();
    await expect(page.getByText('In cancellazione', { exact: true })).toBeVisible();
    await expect(page.getByText(/Cancellato definitivamente il/)).toBeVisible();
    await page.getByRole('button', { name: 'Annulla cancellazione' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Annulla cancellazione' }).click();
    await expect(page.getByText('In cancellazione', { exact: true })).toBeHidden();
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('the activity log lists what happened and filters by type', async ({ page }) => {
    await page.goto('/impostazioni/amministrazione/registro');
    await expect(page.getByRole('heading', { name: 'Registro attività', level: 1 })).toBeVisible();
    await expect(page.getByRole('listitem').first()).toBeVisible();
    await page.getByRole('combobox', { name: 'Tipo' }).click();
    await page.getByRole('option', { name: 'Accessi e sicurezza' }).click();
    await expect(page).toHaveURL(/tipo=auth/);
    await expect(page.getByRole('listitem').filter({ hasText: 'Accesso' }).first()).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('map settings load and save', async ({ page }, info) => {
    // Shared instance setting: saved once per run.
    test.skip(info.project.name !== 'desktop-chromium', 'runs once');
    await page.goto('/impostazioni/amministrazione/mappe');
    const tiles = page.getByRole('textbox', { name: 'Indirizzo delle tessere' });
    await expect(tiles).toHaveValue(/\{z\}\/\{x\}\/\{y\}/);
    await tiles.fill('http://non-sicuro.invalid/{z}/{x}/{y}.png');
    await page.getByRole('button', { name: 'Salva', exact: true }).click();
    await expect(page.getByText('Serve un indirizzo https valido.')).toBeVisible();
    await page.getByRole('button', { name: 'Ripristina OpenStreetMap' }).click();
    await page.getByRole('button', { name: 'Salva', exact: true }).click();
    await expect(page.getByText('Impostazioni delle mappe salvate')).toBeVisible();
  });

  test('backup page: accessible, fits the screen, restore needs the typed word', async ({ page }) => {
    await page.goto('/impostazioni');
    await page
      .getByRole('region', { name: 'Amministrazione' })
      .getByRole('link', { name: /^Backup/ })
      .click();
    await expect(page.getByRole('heading', { name: 'Backup', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Esegui backup ora' })).toBeVisible();
    await expect(page.getByLabel(/Orario/)).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('runs a backup now, then opens and cancels the restore dialog', async ({ page }, info) => {
    // One backup at a time on the shared e2e database: the second project would get "already running".
    test.skip(info.project.name !== 'desktop-chromium', 'runs once');
    test.setTimeout(120_000);
    await page.goto('/impostazioni/amministrazione/backup');
    await page.getByRole('button', { name: 'Esegui backup ora' }).click();
    await expect(page.getByText('Backup avviato.')).toBeVisible();
    await expect(page.getByText('Backup completato.')).toBeVisible({ timeout: 90_000 });
    const history = page.getByRole('list', { name: 'Cronologia' });
    const first = history.getByRole('listitem').first();
    await expect(first.getByText('Riuscito')).toBeVisible();
    await expect(first.getByText('Manuale')).toBeVisible();

    await first.getByRole('button', { name: /Ripristina il backup/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Ripristinare questo backup?' });
    const confirm = dialog.getByRole('button', { name: 'Ripristina' });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('textbox', { name: /Per confermare/ }).fill('ripristina');
    await expect(confirm).toBeDisabled();
    // Never restore here: it would replace the database the other specs are using.
    await dialog.getByRole('button', { name: 'Annulla' }).click();
    await expect(dialog).toBeHidden();
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('NAS form: accessible, fits the screen, tests the connection to the test Samba', async ({ page }) => {
    await page.goto('/impostazioni/amministrazione/backup');
    await page.getByRole('button', { name: 'Aggiungi una destinazione' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nuova destinazione' });
    await expect(dialog).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // Only where a test Samba runs (CI, or `pnpm nas:up` with SMB_TOOLS_DOCKER). Nothing is saved.
    const samba = Boolean(process.env.SMB_TEST_HOST || process.env.SMB_TOOLS_DOCKER);
    if (samba) {
      await dialog.getByLabel(/^Nome/).fill('NAS di prova');
      await dialog.getByLabel(/^Server/).fill(process.env.SMB_TEST_HOST || '127.0.0.1');
      await dialog.getByLabel(/^Cartella condivisa/).fill('backups');
      await dialog.getByLabel(/^Percorso/).fill('spuntino-e2e');
      await dialog.getByLabel(/^Utente/).fill('spuntino');
      await dialog.getByLabel(/^Password/).fill(process.env.SMB_TEST_PASSWORD || 'nas dev%only=#;"q');
      await dialog.getByRole('button', { name: 'Prova la connessione' }).click();
      await expect(dialog.getByText(/Connessione riuscita/)).toBeVisible({ timeout: 15_000 });
    }
    await dialog.getByRole('button', { name: 'Annulla' }).click();
    await expect(dialog).toBeHidden();
  });

  test('cloud form: accessible, fits the screen, recognises the pasted service', async ({ page }) => {
    await page.goto('/impostazioni/amministrazione/backup');
    await page.getByRole('button', { name: 'Aggiungi una destinazione' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nuova destinazione' });
    await dialog.getByRole('radio', { name: 'Cloud' }).click();
    // A long line, like an OAuth token, must scroll inside the field and not widen the dialog.
    await dialog
      .getByLabel(/^Configurazione di rclone/)
      .fill(`[r2]\ntype = s3\nprovider = Cloudflare\nsecret_access_key = ${'a'.repeat(300)}`);
    await expect(dialog.getByText('Servizio: S3 · Cloudflare R2')).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await dialog.getByRole('button', { name: 'Annulla' }).click();
    await expect(dialog).toBeHidden();
  });

  test('tests and saves a cloud destination from a pasted configuration', async ({ page }) => {
    // A test S3 (MinIO): the whole rclone section and a folder inside an existing bucket. Nothing real.
    const config = process.env.CLOUD_TEST_CONFIG;
    const path = process.env.CLOUD_TEST_PATH;
    test.skip(!config || !path, 'needs a test S3: set CLOUD_TEST_CONFIG and CLOUD_TEST_PATH');
    const name = uniqueName('cloud-e2e-');
    await page.goto('/impostazioni/amministrazione/backup');
    await page.getByRole('button', { name: 'Aggiungi una destinazione' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nuova destinazione' });
    await dialog.getByRole('radio', { name: 'Cloud' }).click();
    await dialog.getByLabel(/^Nome/).fill(name);
    await dialog.getByLabel(/^Configurazione di rclone/).fill(config!);
    await dialog.getByLabel(/^Cartella/).fill(path!);
    // Saved switched off: the backups run by the other tests must not copy here.
    await dialog.getByRole('switch', { name: /^Attivo/ }).click();
    await dialog.getByRole('button', { name: 'Prova la connessione' }).click();
    await expect(dialog.getByText(/Connessione riuscita/)).toBeVisible({ timeout: 30_000 });
    await dialog.getByRole('button', { name: 'Salva' }).click();
    await expect(dialog).toBeHidden();
    const list = page.getByRole('list', { name: 'Destinazioni configurate' });
    await expect(list.getByRole('listitem').filter({ hasText: name })).toContainText(path!);
    await page.getByRole('button', { name: `Elimina ${name}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Elimina' }).click();
    await expect(page.getByRole('button', { name: `Elimina ${name}` })).toHaveCount(0);
  });
});

test.describe('administration (plain user)', () => {
  test('no Amministrazione group and no admin pages', async ({ page }) => {
    await page.goto('/impostazioni');
    await expect(page.getByRole('heading', { name: 'Impostazioni', level: 1 })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Amministrazione' })).toHaveCount(0);
    await page.goto('/impostazioni/amministrazione/utenti');
    await expect(page.getByText('Questa sezione è riservata agli amministratori.')).toBeVisible();
    expect((await page.request.get('/api/admin/users')).status()).toBe(403);
  });

  test('exports my data as a JSON file', async ({ page }) => {
    await page.goto('/profilo');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Esporta i miei dati' }).click();
    expect((await download).suggestedFilename()).toMatch(/^spuntino-e2e\.user-\d{4}-\d{2}-\d{2}\.json$/);
  });
});

test.describe('deleting my own account', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('needs my password and my username typed, then signs me out', async ({ browser, page }) => {
    // A throwaway account made by the admin through the API.
    const admin = await browser.newContext({ storageState: ADMIN_STORAGE_STATE });
    const username = uniqueName('e2e.via');
    const created = await admin.request.post('/api/admin/users', {
      data: { username, role: 'user', email: `${username}@example.test` },
      headers: { Origin: E2E_BASE_URL },
    });
    expect(created.status()).toBe(201);
    const { temporaryPassword } = (await created.json()) as { temporaryPassword: string };
    await admin.close();

    const headers = { Origin: E2E_BASE_URL };
    expect(
      (
        await page.request.post('/api/auth/login', {
          data: { identifier: username, password: temporaryPassword },
          headers,
        })
      ).ok(),
    ).toBe(true);
    const changed = await page.request.post('/api/auth/password', {
      data: { currentPassword: temporaryPassword, newPassword: NEW_PASSWORD },
      headers,
    });
    expect(changed.ok()).toBe(true);

    await page.goto('/profilo');
    await page.getByRole('button', { name: 'Elimina il mio account' }).click();
    const dialog = page.getByRole('dialog', { name: 'Eliminare il tuo account?' });
    const confirm = dialog.getByRole('button', { name: 'Elimina account' });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('textbox', { name: `Scrivi ${username} per confermare` }).fill(username);
    await confirm.click();

    const reauth = page.getByRole('dialog', { name: /Conferma/ });
    await reauth.getByLabel('Password', { exact: true }).fill(NEW_PASSWORD);
    await reauth.getByRole('button', { name: 'Conferma' }).click();
    await expect(page.getByRole('heading', { name: 'Bentornato!' })).toBeVisible();
    // Signed out for good (the refused login itself is covered by the integration tests:
    // a failed login here would count against the shared per-IP limit).
    expect((await page.request.get('/api/auth/me')).status()).toBe(401);
  });
});
