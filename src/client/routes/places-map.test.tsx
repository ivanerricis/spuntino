import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import type { PlaceDto } from '@shared/places';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n, { initI18n } from '../i18n';
import { resetPreferences } from '../lib/preferences';
import { PLACE, VISIT, apiError, calls, json, mockApi, openAt, summary, visitedPlace } from '../test/harness';

beforeAll(() => {
  initI18n('it');
  // jsdom has no layout, and Leaflet cannot frame anything in a map of 0 × 0.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(343);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
});
afterEach(async () => {
  act(() => void toast.dismiss());
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'geolocation');
  resetPreferences();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

const VISITED: PlaceDto = visitedPlace([{ ...VISIT, id: 'v2', placeId: 'p2', rating: 4 }], {
  ...PLACE,
  id: 'p2',
  name: 'Gelateria Fantasia',
});
const THIRD: PlaceDto = { ...PLACE, id: 'p3', name: 'Forno Tre Spighe' };
const pin = (p: PlaceDto, lat: number, lng: number) => ({ ...summary(p), hasCoords: true, coords: { lat, lng } });
const list = (items: PlaceDto[]) =>
  json({ items: items.map(summary), total: items.length, counts: { toVisit: 1, visited: 1 } });
const CONFIG = { tileUrl: '/t/{z}/{x}/{y}.png', attribution: 'OSM', geocodingEnabled: true, suggestEnabled: false };
const FAR = [pin(PLACE, 40.85, 14.26), pin(VISITED, 45.46, 9.19)];

const api = (items: unknown[], withoutPosition = 0) =>
  mockApi({
    'GET /api/places': () => list([PLACE, VISITED]),
    'GET /api/places/map': () => json({ items, withoutPosition }),
    'GET /api/map-config': () => json(CONFIG),
  });

function geolocation(answer: { lat: number; lng: number } | 'denied') {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (ok: PositionCallback, fail: PositionErrorCallback) =>
        answer === 'denied'
          ? fail({} as GeolocationPositionError)
          : ok({ coords: { latitude: answer.lat, longitude: answer.lng } } as GeolocationPosition),
    },
  });
}

describe('Map of the places', () => {
  it('opens from the list with one tap, with the same filters, and goes back to the list', async () => {
    const fetchMock = api(FAR, 1);
    openAt('/?stato=visited&q=gel');
    await userEvent.click(await screen.findByRole('button', { name: 'Mappa' }));
    expect(await screen.findByRole('region', { name: 'Mappa dei tuoi luoghi' })).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get('vista')).toBe('mappa');
    const url = String(calls(fetchMock, 'GET', '/api/places/map')[0]![0]);
    expect(url).toContain('status=visited');
    expect(url).toContain('q=gel');
    expect(url).not.toContain('sort');
    expect(screen.getByText('1 senza posizione')).toBeInTheDocument();
    // Columns make no sense on a map.
    await userEvent.click(screen.getByRole('button', { name: /^Filtri/ }));
    const sheet = within(await screen.findByRole('dialog', { name: 'Filtra e ordina' }));
    expect(sheet.getByRole('combobox', { name: 'Ordina per' })).toBeInTheDocument();
    expect(sheet.queryByRole('combobox', { name: 'Vista' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');

    await userEvent.click(screen.getByRole('button', { name: 'Elenco' }));
    expect(screen.queryByRole('region', { name: 'Mappa dei tuoi luoghi' })).not.toBeInTheDocument();
  });

  it('a pin shows its place; closing the card gives the focus back to the pin', async () => {
    api(FAR);
    openAt('/?vista=mappa');
    const marker = await screen.findByRole('button', { name: 'Gelateria Fantasia, Visitato' });
    expect(screen.getByRole('button', { name: 'Da Michele, Da visitare' })).toBeInTheDocument();
    await userEvent.click(marker);
    const card = await screen.findByRole('group', { name: 'Luoghi scelti sulla mappa' });
    const link = within(card).getByRole('link', { name: /Gelateria Fantasia/ });
    expect(link).toHaveAttribute('href', '/luoghi/p2');
    expect(link).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Luoghi scelti sulla mappa' })).not.toBeInTheDocument();
    expect(marker).toHaveFocus();
  });

  it('places in the same building are one pin, that lists them all', async () => {
    api([pin(PLACE, 45, 9), pin(VISITED, 45, 9), pin(THIRD, 45, 9)]);
    openAt('/?vista=mappa');
    await userEvent.click(await screen.findByRole('button', { name: '3 luoghi in questa zona' }));
    const card = await screen.findByRole('group', { name: 'Luoghi scelti sulla mappa' });
    expect(within(card).getAllByRole('listitem')).toHaveLength(3);
    await userEvent.click(within(card).getByRole('button', { name: 'Chiudi la scheda' }));
    expect(screen.queryByRole('group', { name: 'Luoghi scelti sulla mappa' })).not.toBeInTheDocument();
  });

  it('close places are one pin that opens by zooming in', async () => {
    api([...FAR, pin(THIRD, 40.8505, 14.2605)]);
    openAt('/?vista=mappa');
    await userEvent.click(await screen.findByRole('button', { name: '2 luoghi in questa zona' }));
    expect(await screen.findByRole('button', { name: 'Forno Tre Spighe, Da visitare' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Da Michele, Da visitare' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Luoghi scelti sulla mappa' })).not.toBeInTheDocument();
  });

  it('coming back from a place finds the same pin chosen', async () => {
    api(FAR);
    openAt('/?vista=mappa');
    await userEvent.click(await screen.findByRole('button', { name: 'Da Michele, Da visitare' }));
    await userEvent.click(screen.getByRole('button', { name: 'Elenco' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mappa' }));
    const card = await screen.findByRole('group', { name: 'Luoghi scelti sulla mappa' });
    expect(within(card).getByRole('link', { name: /Da Michele/ })).toBeInTheDocument();
  });

  it('"Vicino a me" shows where the user is, without sending it; says so when it cannot', async () => {
    const fetchMock = api(FAR);
    geolocation({ lat: 45.4642, lng: 9.19 });
    openAt('/?vista=mappa');
    await userEvent.click(await screen.findByRole('button', { name: 'Vicino a me' }));
    await waitFor(() => expect(document.querySelector('.places-me')).toBeInTheDocument());
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('45.46'))).toBe(false);
    geolocation('denied');
    await userEvent.click(screen.getByRole('button', { name: 'Vicino a me' }));
    expect(await screen.findByText('Non ho il permesso di usare la tua posizione.')).toBeInTheDocument();
  });

  it('explains an empty map', async () => {
    api([], 2);
    openAt('/?vista=mappa');
    expect(await screen.findByText('Niente da mostrare sulla mappa')).toBeInTheDocument();
  });

  it('an error can be retried', async () => {
    let fail = true;
    mockApi({
      'GET /api/places': () => list([PLACE]),
      'GET /api/places/map': () => (fail ? apiError(500, 'internal') : json({ items: FAR, withoutPosition: 0 })),
      'GET /api/map-config': () => json(CONFIG),
    });
    openAt('/?vista=mappa');
    expect(await screen.findByText('Non riesco a caricare la mappa.', {}, { timeout: 5000 })).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Riprova' }));
    expect(await screen.findByRole('region', { name: 'Mappa dei tuoi luoghi' })).toBeInTheDocument();
  });
});

describe('Order by distance', () => {
  const listUrls = (m: ReturnType<typeof mockApi>) => calls(m, 'GET', '/api/places').map((c) => String(c[0]));

  it('asks the list for the closest places, with a rounded position', async () => {
    const fetchMock = api(FAR);
    geolocation({ lat: 45.464211, lng: 9.191383 });
    openAt('/?ordine=distance');
    expect(await screen.findByText('Da Michele')).toBeInTheDocument();
    expect(listUrls(fetchMock)).toHaveLength(1);
    expect(listUrls(fetchMock)[0]).toContain('lat=45.464&');
    expect(listUrls(fetchMock)[0]).toContain('lng=9.191&');
    expect(listUrls(fetchMock)[0]).toContain('sort=distance');
  });

  it('without the position the list keeps its usual order and says why', async () => {
    const fetchMock = api(FAR);
    geolocation('denied');
    openAt('/?ordine=distance');
    expect(await screen.findByText('Da Michele')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Non riesco a leggere la tua posizione');
    expect(listUrls(fetchMock).every((u) => u.includes('sort=recent'))).toBe(true);
  });

  it('a device without geolocation behaves the same', async () => {
    api(FAR);
    openAt('/?ordine=distance');
    expect(await screen.findByText('Da Michele')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Non riesco a leggere la tua posizione');
  });
});

describe('Trash in the navigation', () => {
  it('has its own item only in the sidebar, highlighted on its page', async () => {
    mockApi({ 'GET /api/places/trash': () => json({ items: [] }) });
    openAt('/cestino');
    const [side, bottom] = await screen.findAllByRole('navigation', { name: 'Navigazione principale' });
    expect(within(side!).getByRole('link', { name: 'Cestino' })).toHaveAttribute('aria-current', 'page');
    expect(within(bottom!).queryByRole('link', { name: 'Cestino' })).not.toBeInTheDocument();
  });
});
