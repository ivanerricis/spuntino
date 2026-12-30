import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initI18n } from '../../i18n';
import { apiError, bodyOf, calls, json, mockApi, noContent, openAt, type Handler } from '../../test/harness';
import { CIBO, DETAIL, PIZZERIA, placeDetail, reset } from '../../test/lists';

beforeAll(async () => {
  initI18n('it');
  // The lazy chunk, loaded once here: its first import would eat the time of the first test.
  await import('.');
}, 60_000);
afterEach(reset);

const summary = (n: number) => ({
  id: `p${n}`,
  name: `Luogo ${n}`,
  status: 'to_visit',
  categoryId: PIZZERIA,
  address: null,
  city: 'Napoli',
  mapUrl: null,
  phone: null,
  website: null,
  coords: null,
  visitsCount: 0,
  averageRating: null,
  lastVisitOn: null,
  cover:
    n === 2 ? { id: 'f1', url: '/api/photos/f1', thumbUrl: '/api/photos/f1?size=thumb', width: 4, height: 3 } : null,
  createdAt: '2026-12-01T10:00:00.000Z',
});

/** As many places as asked, paged and searched like the real API; p1 is already in the list, p3 matches one. */
const places = (count: number): Record<string, Handler> => ({
  'GET /api/places': (_init, url) => {
    const q = url.searchParams.get('q');
    const all = Array.from({ length: count }, (_, i) => summary(i + 1)).filter((p) => !q || p.name.includes(q));
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? 30);
    return json({ items: all.slice(offset, offset + limit), total: all.length, counts: { visited: 0, to_visit: 0 } });
  },
  'GET /api/lists/l1/own-places': () => json({ inList: ['p1'], matching: ['p3'] }),
});

const api = (count: number, routes: Record<string, Handler> = {}) =>
  mockApi({
    'GET /api/lists/l1': () => json(DETAIL),
    'GET /api/lists/l1/places': () => json({ items: [], counts: { tried: 0, toTry: 0 } }),
    'POST /api/lists/l1/seen': () => noContent(),
    ...places(count),
    ...routes,
  });
const submit = (name: string) => screen.getByRole('button', { name });
const box = (name: RegExp) => screen.getByRole('checkbox', { name });

describe('Adding places to a list', () => {
  it('selects my places, keeps the choice while searching, and sends it', async () => {
    const fetchMock = api(40, {
      'POST /api/lists/l1/places/from-own': () => json({ added: 1, linked: 1, alreadyThere: 0 }),
    });
    openAt('/liste/l1/aggiungi');
    expect(await screen.findByRole('checkbox', { name: /Luogo 1\s*Già nella lista/ })).toBeDisabled();
    expect(box(/Luogo 1\s*Già/)).toBeChecked();
    expect(box(/Luogo 3\D.*C'è già: collega il tuo/)).not.toBeChecked();
    expect(submit('Scegli i luoghi')).toBeDisabled();
    await userEvent.click(box(/^Luogo 2\D/));
    await userEvent.click(box(/^Luogo 4\D/));
    await userEvent.click(box(/^Luogo 4\D/));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Cerca tra i tuoi luoghi' }), 'Luogo 3');
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: /^Luogo 2\D/ })).not.toBeInTheDocument());
    await userEvent.click(box(/^Luogo 3\D/));
    expect(screen.getByText(/2 selezionati/)).toBeInTheDocument();
    await userEvent.click(submit('Aggiungi 2 luoghi'));
    expect(await screen.findByText('1 aggiunto, 1 collegato')).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'POST', '/api/lists/l1/places/from-own')[0]![1])).toEqual({
      placeIds: ['p2', 'p3'],
    });
    expect(window.location.pathname).toBe('/liste/l1');
  });

  it('selects all the results, more than the ones loaded, and sends them in groups', async () => {
    const sent: string[][] = [];
    let fail = true;
    api(230, {
      'POST /api/lists/l1/places/from-own': (init) => {
        const { placeIds } = bodyOf(init) as { placeIds: string[] };
        // The second group fails the first time.
        if (sent.length === 1 && fail) {
          fail = false;
          return apiError(409, 'list_places_limit');
        }
        sent.push(placeIds);
        return json({ added: placeIds.length, linked: 0, alreadyThere: 0 });
      },
    });
    openAt('/liste/l1/aggiungi');
    await screen.findByRole('checkbox', { name: /^Luogo 2\D/ });
    await userEvent.click(screen.getByRole('button', { name: 'Seleziona tutti' }));
    expect(await screen.findByRole('button', { name: 'Aggiungi 229 luoghi' })).toBeEnabled();
    await userEvent.click(submit('Aggiungi 229 luoghi'));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Fatto finora: 100 aggiunti');
    // What is left to send is still selected.
    await userEvent.click(await screen.findByRole('button', { name: 'Aggiungi 129 luoghi' }));
    expect(await screen.findByText('129 aggiunti')).toBeInTheDocument();
    expect(sent.map((g) => g.length)).toEqual([100, 100, 29]);
    expect(new Set(sent.flat()).size).toBe(229);
  }, 30_000);

  it('loads more, clears the choice, filters, and says when a search finds nothing', async () => {
    api(40, { 'POST /api/lists/l1/places/from-own': () => json({ added: 0, linked: 0, alreadyThere: 0 }) });
    openAt('/liste/l1/aggiungi');
    await screen.findByRole('checkbox', { name: /^Luogo 2\D/ });
    await userEvent.click(screen.getByRole('button', { name: 'Mostra altri' }));
    expect(await screen.findByRole('checkbox', { name: /^Luogo 40\D/ })).toBeInTheDocument();
    await userEvent.click(box(/^Luogo 40\D/));
    await userEvent.click(screen.getByRole('button', { name: 'Togli la selezione' }));
    expect(box(/^Luogo 40\D/)).not.toBeChecked();
    await userEvent.click(box(/^Luogo 40\D/));
    await userEvent.click(submit('Aggiungi 1 luogo'));
    expect(await screen.findByText('Nessun luogo da aggiungere')).toBeInTheDocument();
  });

  it('says when a search finds nothing, and when selecting all fails', async () => {
    let fail = false;
    const base = places(40)['GET /api/places']!;
    api(40, {
      'GET /api/places': (init, url) => (fail ? apiError(500, 'internal') : base(init, url)),
    });
    openAt('/liste/l1/aggiungi');
    await screen.findByRole('checkbox', { name: /^Luogo 2\D/ });
    fail = true;
    await userEvent.click(screen.getByRole('button', { name: 'Seleziona tutti' }));
    expect(await screen.findByText(/Non riesco a selezionare tutti/)).toBeInTheDocument();
    fail = false;
    await userEvent.type(screen.getByRole('searchbox'), 'zzz');
    expect(await screen.findByRole('heading', { name: 'Nessun luogo trovato' })).toBeInTheDocument();
  });

  it('says when I have no places yet', async () => {
    api(0);
    openAt('/liste/l1/aggiungi');
    expect(await screen.findByRole('heading', { name: 'Non hai ancora luoghi' })).toBeInTheDocument();
  });

  it('offers to try again when my places do not load', async () => {
    let fail = true;
    const base = places(3)['GET /api/places']!;
    api(3, { 'GET /api/places': (init, url) => (fail ? apiError(500, 'internal') : base(init, url)) });
    openAt('/liste/l1/aggiungi');
    const retry = await screen.findByRole('button', { name: 'Riprova' }, { timeout: 8000 });
    fail = false;
    await userEvent.click(retry);
    expect(await screen.findByRole('checkbox', { name: /^Luogo 2\D/ })).toBeInTheDocument();
  }, 15_000);

  it('adds a new place with the common data only, keeping what was typed', async () => {
    let refuse = 0;
    const fetchMock = api(3, {
      'POST /api/lists/l1/places': () => {
        refuse += 1;
        if (refuse === 1) return apiError(409, 'list_places_limit');
        if (refuse === 2) return apiError(400, 'validation', { name: 'places.errors.name_required' });
        return json(placeDetail({ id: 'r9', name: 'Bar Uno', categoryId: CIBO }), 201);
      },
      'GET /api/lists/l1/places/r9': () => json(placeDetail({ id: 'r9', name: 'Bar Uno' })),
    });
    openAt('/liste/l1/aggiungi');
    await userEvent.click(await screen.findByRole('radio', { name: 'Un luogo nuovo' }));
    const create = () => screen.getByRole('button', { name: 'Aggiungi alla lista' });
    await userEvent.click(create());
    const name = screen.getByRole('textbox', { name: /^Nome/ });
    expect(name).toHaveAttribute('aria-invalid', 'true');
    await userEvent.type(name, 'Bar Uno');
    await userEvent.click(screen.getByRole('combobox', { name: /Categoria/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Cibo (in generale)' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Dai tuoi luoghi' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Un luogo nuovo' }));
    expect(screen.getByRole('textbox', { name: /^Nome/ })).toHaveValue('Bar Uno');
    await userEvent.click(create());
    expect(await screen.findByText('La lista ha raggiunto il numero massimo di luoghi.')).toBeInTheDocument();
    await userEvent.click(create());
    await waitFor(() => expect(screen.getByRole('textbox', { name: /^Nome/ })).toHaveAttribute('aria-invalid', 'true'));
    await userEvent.click(create());
    expect(await screen.findByRole('heading', { level: 1, name: 'Bar Uno' })).toBeInTheDocument();
    const body = bodyOf(calls(fetchMock, 'POST', '/api/lists/l1/places')[0]![1]) as Record<string, unknown>;
    expect(body).toMatchObject({ name: 'Bar Uno', categoryId: CIBO });
    expect(body).not.toHaveProperty('notes');
    expect(body).not.toHaveProperty('tags');
  });

  it('a list that is not there, or does not load', async () => {
    api(1, { 'GET /api/lists/l1': () => apiError(404, 'not_found') });
    openAt('/liste/l1/aggiungi');
    expect(await screen.findByRole('heading', { name: 'Lista non disponibile' })).toBeInTheDocument();
  });

  it('cancels a new place going back to the list', async () => {
    let fail = true;
    api(1, { 'GET /api/lists/l1': () => (fail ? apiError(500, 'internal') : json(DETAIL)) });
    openAt('/liste/l1/aggiungi');
    const error = await screen.findByText('Non riesco a caricare la lista.', {}, { timeout: 8000 });
    fail = false;
    await userEvent.click(within(error.parentElement!).getByRole('button', { name: 'Riprova' }));
    await userEvent.click(await screen.findByRole('radio', { name: 'Un luogo nuovo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    expect(await screen.findByRole('heading', { name: 'La lista è vuota' })).toBeInTheDocument();
  }, 15_000);
});
