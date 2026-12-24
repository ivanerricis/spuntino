/** A refetch that fails in the background must not take away what is on screen (and being typed). */
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n, { initI18n } from '../i18n';
import { ADMIN, ME, PLACE, apiError, calls, json, mockApi, openAt, summary } from '../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  act(() => void toast.dismiss());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

const pause = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

/** Comes back to the tab two minutes later: stale queries are fetched again. Waits until `path` has failed. */
async function refetchFails(fetchMock: ReturnType<typeof mockApi>, path: string, status = 500) {
  const before = calls(fetchMock, 'GET', path).length;
  // 4xx answers are never retried; the others once, after a second.
  const expected = before + (status < 500 ? 1 : 2);
  const later = Date.now() + 120_000;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
  act(() => void window.dispatchEvent(new Event('visibilitychange')));
  await waitFor(() => expect(calls(fetchMock, 'GET', path)).toHaveLength(expected), { timeout: 4000 });
  clock.mockRestore();
  await pause(50);
}

const nameBox = () => screen.findByRole('textbox', { name: 'Nome' });

describe('Signed-in gate', () => {
  it('keeps the page and the typed text when re-reading the session fails', async () => {
    let status = 200;
    const fetchMock = mockApi({
      'GET /api/auth/me': () => (status === 200 ? json(ME) : apiError(status, 'internal')),
    });
    openAt('/aggiungi');
    await userEvent.type(await nameBox(), 'Sorbillo');
    status = 500;
    await refetchFails(fetchMock, '/api/auth/me');
    expect(screen.getByRole('textbox', { name: 'Nome' })).toHaveValue('Sorbillo');
    expect(screen.queryByRole('button', { name: 'Riprova' })).not.toBeInTheDocument();
  }, 30_000);

  it('a signed-out answer still shows the login, also when a later check fails', async () => {
    let status = 401;
    const fetchMock = mockApi({ 'GET /api/auth/me': () => apiError(status, 'auth.required') });
    openAt('/aggiungi');
    expect(await screen.findByRole('button', { name: 'Accedi' })).toBeInTheDocument();
    status = 500;
    await refetchFails(fetchMock, '/api/auth/me');
    expect(screen.getByRole('button', { name: 'Accedi' })).toBeInTheDocument();
  });

  it('shows the error when the very first load fails', async () => {
    mockApi({ 'GET /api/auth/me': () => apiError(500, 'internal') });
    openAt('/');
    expect(await screen.findByRole('button', { name: 'Riprova' })).toBeInTheDocument();
  });
});

describe('Place form', () => {
  it.each([500, 404])(
    'editing keeps the typed text when reading the place again answers %i',
    async (failure) => {
      let status = 200;
      const fetchMock = mockApi({
        'GET /api/places/p1': () => (status === 200 ? json(PLACE) : apiError(status, 'x')),
      });
      openAt('/luoghi/p1/modifica');
      const name = await nameBox();
      await userEvent.clear(name);
      await userEvent.type(name, 'Nuovo nome');
      status = failure;
      await refetchFails(fetchMock, '/api/places/p1', failure);
      expect(screen.getByRole('textbox', { name: 'Nome' })).toHaveValue('Nuovo nome');
    },
    30_000,
  );

  it('adding stays usable when the map settings fail and the form asks for them again', async () => {
    let asked = 0;
    const fetchMock = mockApi({
      // An error first, then an answer that does not arrive.
      'GET /api/map/config': () => (asked++ === 0 ? apiError(403, 'forbidden') : new Promise<Response>(() => {})),
    });
    openAt('/aggiungi');
    await userEvent.type(await nameBox(), 'Sorbillo');
    expect(calls(fetchMock, 'GET', '/api/map/config')).toHaveLength(2);
    expect(screen.getByRole('textbox', { name: 'Nome' })).toHaveValue('Sorbillo');
  });
});

describe('Place page', () => {
  it('stays on screen after a server error, says "not found" once the place is deleted elsewhere', async () => {
    let status = 200;
    const fetchMock = mockApi({
      'GET /api/places/p1': () => (status === 200 ? json(PLACE) : apiError(status, 'x')),
    });
    openAt('/luoghi/p1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Da Michele' })).toBeInTheDocument();
    status = 500;
    await refetchFails(fetchMock, '/api/places/p1');
    expect(screen.getByRole('heading', { level: 1, name: 'Da Michele' })).toBeInTheDocument();
    status = 404;
    await refetchFails(fetchMock, '/api/places/p1', 404);
    expect(await screen.findByText('Questo luogo non esiste o è stato eliminato.')).toBeInTheDocument();
  }, 30_000);
});

describe('Place list', () => {
  it('a failed next page keeps the places already loaded and says why', async () => {
    mockApi({
      'GET /api/places': (_, url) =>
        url.searchParams.get('offset') === '0'
          ? json({ items: [summary(PLACE)], total: 2, counts: { toVisit: 2, visited: 0 } })
          : apiError(403, 'forbidden'),
    });
    openAt('/');
    await userEvent.click(await screen.findByRole('button', { name: 'Mostra altri' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('Da Michele')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mostra altri' })).toBeEnabled();
  });
});

describe('A list whose first load fails', () => {
  it.each([
    ['/cestino', '/api/places/trash', 'Il cestino è vuoto', { items: [] }],
    ['/impostazioni/categorie', '/api/categories', 'Ancora nessuna categoria tua', { categories: [] }],
    ['/impostazioni/categorie-comuni', '/api/admin/categories', undefined, { categories: [] }],
  ])('%s says so and can be retried, instead of looking empty', async (page, api, empty, body) => {
    let broken = true;
    mockApi({ [`GET ${api}`]: () => (broken ? apiError(403, 'forbidden') : json(body)) }, ADMIN);
    openAt(page);
    const retry = await screen.findByRole('button', { name: 'Riprova' });
    if (empty) expect(screen.queryByText(empty)).not.toBeInTheDocument();
    broken = false;
    await userEvent.click(retry);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Riprova' })).not.toBeInTheDocument());
    if (empty) expect(await screen.findByText(empty)).toBeInTheDocument();
  });

  it('keeps showing the trash already loaded when reading it again fails', async () => {
    let status = 200;
    const fetchMock = mockApi({
      'GET /api/places/trash': () =>
        status === 200
          ? json({ items: [{ ...summary(PLACE), purgeAt: '2027-01-20T10:00:00.000Z' }] })
          : apiError(status, 'x'),
    });
    openAt('/cestino');
    expect(await screen.findByText('Da Michele')).toBeInTheDocument();
    status = 403;
    await refetchFails(fetchMock, '/api/places/trash', 403);
    expect(screen.getByText('Da Michele')).toBeInTheDocument();
  });
});

describe('Place search and navigation', () => {
  /** The API filters by name, as the server does. */
  const places = () =>
    mockApi({
      'GET /api/places': (_, url) => {
        const q = (url.searchParams.get('q') ?? '').toLowerCase();
        const items = [PLACE, { ...PLACE, id: 'p2', name: 'Sorbillo' }]
          .filter((p) => p.name.toLowerCase().includes(q))
          .map(summary);
        return json({ items, total: items.length, counts: { toVisit: 2, visited: 0 } });
      },
    });
  const box = () => screen.findByRole('searchbox', { name: /Cerca/ });
  const tapPlaces = () => userEvent.click(screen.getAllByRole('link', { name: 'Luoghi' })[0]!);

  it('tapping "Luoghi" after a search empties the field and shows everything; back brings the search back', async () => {
    places();
    openAt('/');
    await userEvent.type(await box(), 'sorb');
    await waitFor(() => expect(screen.queryByText('Da Michele')).not.toBeInTheDocument());
    expect(window.location.search).toBe('?q=sorb');

    await tapPlaces();
    expect(await screen.findByText('Da Michele')).toBeInTheDocument();
    expect(await box()).toHaveValue('');
    await pause(400);
    expect(window.location.search).toBe('');

    act(() => window.history.back());
    await waitFor(async () => expect(await box()).toHaveValue('sorb'));
    await pause(400);
    expect(window.location.search).toBe('?q=sorb');
  });

  it('typing on while the address catches up loses no characters', async () => {
    places();
    openAt('/?q=da');
    const field = await box();
    expect(field).toHaveValue('da');
    for (const [more, shown] of [
      [' mi', 'da mi'],
      ['che', 'da miche'],
    ] as const) {
      await userEvent.type(field, more);
      await pause(300);
      expect(field).toHaveValue(shown);
    }
    await userEvent.type(field, 'le', { delay: 40 });
    await waitFor(() => expect(window.location.search).toBe('?q=da+michele'));
    expect(field).toHaveValue('da michele');
    await userEvent.clear(field);
    await waitFor(() => expect(window.location.search).toBe(''));
    expect(field).toHaveValue('');
  });
});

describe('Admin pages', () => {
  it.each([
    ['/impostazioni/amministrazione', '/api/admin/summary'],
    ['/impostazioni/amministrazione/backup', '/api/admin/backups'],
    ['/impostazioni/amministrazione/mappe', '/api/admin/settings/maps'],
    ['/impostazioni/amministrazione/utenti/u1', '/api/admin/users/u1'],
  ])('%s still says why when there is nothing to show', async (page, api) => {
    mockApi({ [`GET ${api}`]: () => apiError(404, 'not_found') }, ADMIN);
    openAt(page);
    expect(await screen.findByText('Non trovato: forse è stato eliminato.')).toBeInTheDocument();
  });
});
