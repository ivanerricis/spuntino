import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { E2E_NOEMAIL_PASSWORD, E2E_NOEMAIL_USERS, MAILPIT_API } from './e2e-env';
import { settle } from './settle';

// Starts signed out; SMTP points at Mailpit (global-setup).
test.use({ storageState: { cookies: [], origins: [] } });
// The account without an email is used up by the first attempt: a retry could only fail somewhere else.
test.describe.configure({ retries: 0 });

const NEW_PASSWORD = 'arancini caldi al mercato del sabato';

async function seriousViolations(page: Page) {
  await settle(page);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

/** Path and hash of the link to `path` sent to `to`: the public host in the email may differ from the test one. */
async function emailedLink(request: APIRequestContext, to: string, path: string): Promise<string> {
  let link = '';
  await expect
    .poll(
      async () => {
        const list = (await (await request.get(`${MAILPIT_API}/api/v1/messages`)).json()) as {
          messages: { ID: string; To: { Address: string }[] }[];
        };
        // Newest first.
        for (const m of list.messages.filter((x) => x.To.some((r) => r.Address === to))) {
          const full = (await (await request.get(`${MAILPIT_API}/api/v1/message/${m.ID}`)).json()) as { Text: string };
          const found = new RegExp(`${path}#token=[A-Za-z0-9_-]+`).exec(full.Text);
          if (found) {
            link = found[0];
            return true;
          }
        }
        return false;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return link;
}

async function signIn(page: Page, identifier: string, password: string) {
  await page.getByLabel('Nome utente o email').fill(identifier);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Accedi' }).click();
}

test('adds an email, confirms it, then recovers the password with it', async ({ page, request }, info) => {
  const username = E2E_NOEMAIL_USERS[info.project.name]!;
  // New for every run: older messages stay in Mailpit.
  const email = `${username}.${Date.now()}@example.test`;

  await page.goto('/');
  await signIn(page, username, E2E_NOEMAIL_PASSWORD);
  await expect(page.getByRole('heading', { name: 'Aggiungi la tua email' })).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('button', { name: 'Aggiungi email' }).click();
  await expect(page.getByText(`Ti abbiamo mandato un link a ${email}.`)).toBeVisible();

  await page.goto(await emailedLink(request, email, '/conferma-email'));
  await expect(page.getByRole('heading', { name: 'Email confermata' })).toBeVisible();
  await expect(page).not.toHaveURL(/token=/);
  expect(await seriousViolations(page)).toEqual([]);
  await page.getByRole('link', { name: 'Vai a Spuntino' }).click();

  await page.goto('/impostazioni');
  await page.getByRole('button', { name: 'Esci' }).click();
  await page.getByRole('link', { name: 'Password dimenticata?' }).click();
  // The login form has a field with the same name: wait for the new page before filling it.
  await expect(page.getByRole('heading', { name: 'Password dimenticata?', level: 1 })).toBeVisible();
  await page.getByRole('textbox', { name: 'Nome utente o email' }).fill(email);
  await expect(page.getByRole('textbox', { name: 'Nome utente o email' })).toHaveValue(email);
  expect(await seriousViolations(page)).toEqual([]);
  await page.getByRole('button', { name: 'Mandami il link' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Se esiste un account' })).toBeVisible();

  await page.goto(await emailedLink(request, email, '/reimposta-password'));
  await page.getByLabel('Nuova password', { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('Ripeti la nuova password').fill(NEW_PASSWORD);
  expect(await seriousViolations(page)).toEqual([]);
  await page.getByRole('button', { name: 'Salva la password' }).click();
  await expect(page.getByText('Password cambiata. Ora accedi.')).toBeVisible();

  await signIn(page, email, NEW_PASSWORD);
  await expect(page.getByRole('button', { name: 'Accedi' })).toHaveCount(0);
  await expect(
    page.getByRole('navigation', { name: 'Navigazione principale' }).filter({ visible: true }),
  ).toBeVisible();
});
