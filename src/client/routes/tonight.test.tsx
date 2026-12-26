import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PlaceDto } from '@shared/places';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../i18n';
import {
  PLACE,
  VISIT,
  apiError,
  calls,
  json,
  mockApi,
  openAt,
  summary,
  visitedPlace,
  type Handler,
} from '../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
});

const OTHER: PlaceDto = { ...PLACE, id: 'p2', name: 'Forno Tre Spighe' };
const LOVED = visitedPlace([{ ...VISIT, rating: 5 }], { ...PLACE, id: 'p3', name: 'Gelateria Fantasia' });
const picked = (p: PlaceDto) => ({ ...summary(p), address: p.address, coords: p.coords });

function api(pick: Handler, counts = { toVisit: 2, visited: 1 }) {
  const items = [PLACE, OTHER, LOVED].map(summary);
  return mockApi({
    'GET /api/places': () => json({ items, total: 3, counts }),
    'GET /api/places/cities': () => json({ cities: ['Napoli'] }),
    'GET /api/places/pick': pick,
  });
}
const queries = (fetchMock: ReturnType<typeof mockApi>) =>
  calls(fetchMock, 'GET', '/api/places/pick').map(([url]) =>
    Object.fromEntries(new URL(String(url), window.location.origin).searchParams),
  );
const openSheet = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Dove mangio stasera?' }));
  return within(await screen.findByRole('dialog', { name: 'Dove mangio stasera?' }));
};

describe('Dove mangio stasera?', () => {
  it('picks a place, then another one, and links to it and to the maps app', async () => {
    const fetchMock = api((_, url) =>
      json({ total: 2, place: picked(url.searchParams.get('exclude') === PLACE.id ? OTHER : PLACE) }),
    );
    openAt('/');
    const sheet = await openSheet();
    expect(await sheet.findByText(PLACE.name)).toBeInTheDocument();
    expect(sheet.getByRole('link', { name: 'Apri la scheda' })).toHaveAttribute('href', `/luoghi/${PLACE.id}`);
    expect(sheet.getByRole('link', { name: /^Portami lì/ })).toHaveAttribute('href', expect.stringContaining('maps'));

    await userEvent.click(sheet.getByRole('button', { name: 'Un altro' }));
    expect(await sheet.findByText(OTHER.name)).toBeInTheDocument();
    expect(queries(fetchMock)).toEqual([{ from: 'to_visit' }, { from: 'to_visit', exclude: PLACE.id }]);
  });

  it('picks among the favourites, by city; says when it is the only one and when there is none', async () => {
    const fetchMock = api((_, url) =>
      url.searchParams.get('from') === 'favorites' && !url.searchParams.get('city')
        ? json({ total: 1, place: picked(LOVED) })
        : json({ total: 0, place: null }),
    );
    openAt('/da-visitare');
    const sheet = await openSheet();
    expect(await sheet.findByText('Nessun luogo da provare con questi filtri.')).toBeInTheDocument();
    expect(sheet.getByRole('button', { name: 'Un altro' })).toBeDisabled();

    await userEvent.click(sheet.getByRole('radio', { name: 'I miei preferiti' }));
    expect(await sheet.findByText(LOVED.name)).toBeInTheDocument();
    expect(sheet.getByText("È l'unico che corrisponde.")).toBeInTheDocument();
    expect(sheet.getByRole('button', { name: 'Un altro' })).toBeDisabled();

    await userEvent.click(sheet.getByRole('combobox', { name: 'Città' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Napoli' }));
    expect(await sheet.findByText('Nessun luogo con almeno 4 stelle con questi filtri.')).toBeInTheDocument();
    expect(queries(fetchMock).at(-1)).toEqual({ from: 'favorites', city: 'Napoli' });
  });

  it('starts from the favourites when nothing is left to try, and can try again after an error', async () => {
    let broken = true;
    const fetchMock = api(() => (broken ? apiError(400, 'validation') : json({ total: 1, place: picked(LOVED) })), {
      toVisit: 0,
      visited: 1,
    });
    openAt('/');
    const sheet = await openSheet();
    expect(await sheet.findByRole('alert')).toHaveTextContent('Non riesco a scegliere un luogo.');
    broken = false;
    await userEvent.click(sheet.getByRole('button', { name: 'Riprova' }));
    expect(await sheet.findByText(LOVED.name)).toBeInTheDocument();
    expect(queries(fetchMock)[0]).toEqual({ from: 'favorites' });
  });

  it('is not shown while a filter is active', async () => {
    const row = () => screen.queryByRole('button', { name: 'Dove mangio stasera?' });
    api(() => json({ total: 0, place: null }));
    openAt('/?citta=Napoli');
    expect(await screen.findByText(PLACE.name)).toBeInTheDocument();
    expect(row()).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Togli il filtro/ }));
    await waitFor(() => expect(row()).toBeInTheDocument());
  });
});
