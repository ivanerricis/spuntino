import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STORAGE_STATE, E2E_BASE_URL } from './e2e-env';
import { settle } from './settle';

/**
 * WCAG 2.2 AA audit of every screen (docs/analisi.md, phase 7): axe with the A/AA rules of WCAG 2.0, 2.1 and
 * 2.2 in light, dark and high contrast, with every main colour, plus checks axe cannot make: reflow at 320 px
 * with the largest text, and focus never hidden behind the bottom bar. Every violation counts, not only
 * the serious ones. Automated checks are a subset of WCAG: keyboard and screen reader checks stay manual.
 */
test.use({ storageState: ADMIN_STORAGE_STATE });

const ACCENTS = [
  'arancio',
  'pomodoro',
  'lampone',
  'melanzana',
  'mirtillo',
  'menta',
  'basilico',
  'pistacchio',
  'zafferano',
  'cacao',
  'fragola',
  'confetto',
] as const;

type Prefs = {
  theme?: 'light' | 'crema' | 'rosa' | 'menta' | 'lavanda' | 'dark' | 'blu' | 'nero';
  contrast?: 'high';
  accent?: string;
  text?: 'xl';
  cardFields?: string[];
};

let placeId = '';
let listId = '';
let listPlaceId = '';
/** As long as a tag can be, in one word. */
const LONG_TAG = 'Precipitevolissimevolmentebuon';

test.beforeAll(async ({ browser }) => {
  // One place of the admin's own, visited (one visit with a review and an amount), with notes: detail and edit pages need it.
  const context = await browser.newContext({ storageState: ADMIN_STORAGE_STATE, baseURL: E2E_BASE_URL });
  const request = context.request;
  const { categories } = (await (await request.get('/api/categories')).json()) as {
    categories: { id: string; nameKey: string | null }[];
  };
  const category = categories.find((c) => c.nameKey === 'categories.gelateria')!;
  const created = await request.post('/api/places', {
    headers: { Origin: E2E_BASE_URL },
    data: {
      name: 'Gelateria Audit',
      categoryId: category.id,
      status: 'visited',
      firstVisit: { rating: 4.5, review: 'Pistacchio ottimo, coda lunga la sera.', spent: 12.5, currency: 'EUR' },
      notes: 'Provare anche la nocciola.',
      city: 'Bologna',
      tags: ['Con amici', LONG_TAG],
      phone: '+39 051 555 0123',
      website: 'https://gelateria-dal-nome-senza-fine.example/menu/gusti-di-stagione',
      coords: { lat: 44.494, lng: 11.343 },
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  placeId = ((await created.json()) as { id: string }).id;
  // A shared list with that place in it: its own screens need both.
  const headers = { Origin: E2E_BASE_URL };
  const list = await request.post('/api/lists', { headers, data: { name: 'Lista Audit', shareOpinions: true } });
  expect(list.status(), await list.text()).toBe(201);
  listId = ((await list.json()) as { id: string }).id;
  const added = await request.post(`/api/lists/${listId}/places/from-own`, { headers, data: { placeIds: [placeId] } });
  expect(added.ok(), await added.text()).toBe(true);
  const rows = (await (await request.get(`/api/lists/${listId}/places`)).json()) as { items: { id: string }[] };
  listPlaceId = rows.items[0]!.id;
  await context.close();
});

// The maps need no real tiles, and the tests ask nothing of OpenStreetMap.
test.beforeEach(({ page }) => page.route('**/tile.openstreetmap.org/**', (route) => route.abort()));

function pages(): string[] {
  return [
    '/',
    '/?vista=mappa',
    `/?etichette=${LONG_TAG}`,
    '/da-visitare',
    '/aggiungi',
    '/importa',
    `/luoghi/${placeId}`,
    `/luoghi/${placeId}/modifica`,
    '/liste',
    `/liste/${listId}`,
    `/liste/${listId}?vista=mappa`,
    `/liste/${listId}/aggiungi`,
    `/liste/${listId}/luoghi/${listPlaceId}`,
    `/liste/${listId}/luoghi/${listPlaceId}/modifica`,
    // Without a token, as below: with one, the server would limit how often it is opened (see lists.spec.ts).
    '/liste/invito',
    '/cestino',
    '/traguardi',
    '/profilo',
    '/impostazioni',
    '/impostazioni/aspetto',
    '/impostazioni/sicurezza',
    '/impostazioni/categorie',
    '/impostazioni/categorie-comuni',
    '/impostazioni/amministrazione',
    '/impostazioni/amministrazione/utenti',
    '/impostazioni/amministrazione/registro',
    '/impostazioni/amministrazione/mappe',
    '/impostazioni/amministrazione/backup',
    '/impostazioni/amministrazione/aggiornamenti',
    '/impostazioni/amministrazione/email',
    // Public pages opened from emails; without a token the last two show their "link not valid" state.
    '/password-dimenticata',
    '/reimposta-password',
    '/conferma-email',
    '/pagina-che-non-esiste',
  ];
}

async function open(page: Page, path: string, prefs: Prefs) {
  await page.addInitScript((p) => localStorage.setItem('spuntino:prefs', JSON.stringify(p)), prefs);
  await page.goto(path);
  await expect(page.locator('main h1')).toBeVisible();
  // Skeletons gone: audit the loaded page, not the placeholder.
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  // The map is loaded on demand: audit it, not the wait for it.
  if (path.includes('vista=mappa')) await expect(page.locator('.leaflet-marker-icon').first()).toBeVisible();
}

async function violations(page: Page, label: string): Promise<string[]> {
  await settle(page);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  return results.violations.flatMap((v) =>
    v.nodes.map(
      (n) =>
        `${label} · ${v.id} (${v.impact}) · ${n.target.join(' ')} · ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`,
    ),
  );
}

const THEMES: [string, Prefs][] = [
  ['chiaro', { theme: 'light' }],
  ['scuro', { theme: 'dark' }],
  ['crema', { theme: 'crema' }],
  ['rosa', { theme: 'rosa' }],
  ['menta', { theme: 'menta' }],
  ['lavanda', { theme: 'lavanda' }],
  ['blu', { theme: 'blu' }],
  ['nero', { theme: 'nero' }],
  ['chiaro alto contrasto', { theme: 'light', contrast: 'high' }],
  ['scuro alto contrasto', { theme: 'dark', contrast: 'high' }],
];

for (const [name, prefs] of THEMES) {
  test(`every screen, theme ${name}`, async ({ page, browserName }) => {
    test.skip(browserName === 'webkit' && !['chiaro', 'scuro'].includes(name), 'colours do not depend on the engine');
    test.setTimeout(browserName === 'webkit' ? 360_000 : 180_000);
    const found: string[] = [];
    for (const path of pages()) {
      await open(page, path, prefs);
      found.push(...(await violations(page, path)));
    }
    expect(found).toEqual([]);
  });
}

// Shown only after a failed backup or when a release is out, so the screens above may never include them.
test.describe('made-up answers', () => {
  // The service worker would answer in place of page.route (seen in WebKit).
  test.use({ serviceWorkers: 'block' });
  test('overview notices, in every theme', async ({ page }) => {
    await page.route('**/api/admin/summary', async (route) => {
      const response = await route.fetch();
      const summary = (await response.json()) as object;
      const update = { version: '99.0.0', url: 'https://example.test/release' };
      const lastBackup = { status: 'failed', at: new Date().toISOString() };
      await route.fulfill({ response, json: { ...summary, update, lastBackup } });
    });
    const found: string[] = [];
    for (const [name, prefs] of THEMES) {
      await open(page, '/impostazioni/amministrazione', prefs);
      await expect(page.getByText(/99\.0\.0/)).toBeVisible();
      await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
      found.push(...(await violations(page, name)));
    }
    expect(found).toEqual([]);
  });
});

// One test per background, so they run side by side.
for (const theme of ['light', 'crema', 'rosa', 'menta', 'lavanda', 'dark', 'blu', 'nero'] as const) {
  test(`every main colour, on the ${theme} background`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'colours do not depend on the layout');
    test.setTimeout(300_000);
    const found: string[] = [];
    for (const accent of ACCENTS) {
      for (const path of ['/', `/luoghi/${placeId}`, '/impostazioni/aspetto']) {
        await open(page, path, { theme, accent });
        found.push(...(await violations(page, `${accent}/${theme} ${path}`)));
      }
    }
    expect(found).toEqual([]);
  });
}

// A sheet, so not among the screens above.
for (const theme of ['light', 'dark'] as const) {
  test(`the dice of a shared list, ${theme}`, async ({ page }) => {
    await open(page, `/liste/${listId}`, { theme });
    await page.getByRole('button', { name: 'Dove mangio stasera?' }).click();
    const sheet = page.getByRole('dialog', { name: 'Dove mangio stasera?' });
    await expect(sheet.getByRole('link', { name: 'Apri la scheda' })).toBeVisible();
    expect(await violations(page, theme)).toEqual([]);
  });
}

// 320 px (WCAG 1.4.10), then tablet portrait and the width where the sidebar replaces the bottom bar.
for (const width of [320, 768, 1024]) {
  test(`reflow at ${width} px with the largest text: nothing scrolls sideways`, async ({ page, isMobile }) => {
    test.skip(isMobile && width > 320, 'tablet widths run once, on desktop');
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 800 });
    const wide: string[] = [];
    for (const path of pages()) {
      await open(page, path, { text: 'xl', cardFields: ['photo', 'category', 'city', 'rating', 'visits', 'tags'] });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 0) wide.push(`${path}: ${overflow}px`);
    }
    expect(wide).toEqual([]);
  });
}

test('keyboard focus is never hidden behind the bottom bar', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the bottom bar exists only on phones');
  const hidden: string[] = [];
  for (const path of ['/', '/impostazioni', `/luoghi/${placeId}`, '/impostazioni/amministrazione/backup']) {
    await open(page, path, {});
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const covered = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        const bar = document.querySelector('[data-bottom-nav] > *');
        if (!bar || bar.contains(el)) return null;
        const r = el.getBoundingClientRect();
        const b = bar.getBoundingClientRect();
        // WCAG 2.4.11: not entirely hidden. Report it when the whole element is under the bar.
        return r.top >= b.top && r.bottom <= b.bottom + 1
          ? (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim().slice(0, 40)
          : null;
      });
      if (covered) hidden.push(`${path}: ${covered}`);
    }
  }
  expect(hidden).toEqual([]);
});

test('a skip link reaches the main content first', async ({ page, browserName }) => {
  await open(page, '/', {});
  // Safari's Tab skips links unless its settings say otherwise: there the link is only reached another way.
  if (browserName === 'webkit') await page.locator('a[href="#main"]').focus();
  else await page.keyboard.press('Tab');
  const first = page.locator(':focus');
  await expect(first).toHaveAttribute('href', '#main');
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
});
