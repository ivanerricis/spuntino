import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ListPlaceDto } from '@shared/lists';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../../i18n';
import { apiError, json, ME, mockApi, noContent, openAt, type Handler } from '../../test/harness';
import { DETAIL, placeDetail, reset, row } from '../../test/lists';

beforeAll(async () => {
  initI18n('it');
  // jsdom has no layout, and Leaflet cannot frame anything in a map of 0 × 0.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(343);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
  await import('.');
}, 60_000);
afterEach(reset);

const PLACES: ListPlaceDto[] = [
  row({ id: 'r1', name: 'Osteria Nuova', coords: { lat: 40.85, lng: 14.26 }, isNew: true }),
  row({
    id: 'r2',
    name: 'Pizzeria Luna',
    coords: { lat: 45.46, lng: 9.19 },
    tried: true,
    opinions: [{ userId: 'u2', rating: 4, visitCount: 1 }],
  }),
  row({ id: 'r3', name: 'Forno Spighe' }),
];
const CONFIG = { tileUrl: '/t/{z}/{x}/{y}.png', attribution: 'OSM', geocodingEnabled: true, suggestEnabled: false };

const api = (items: ListPlaceDto[] = PLACES, routes: Record<string, Handler> = {}) =>
  mockApi({
    'GET /api/lists/l1': () => json(DETAIL),
    'GET /api/lists/l1/places': () => json({ items, counts: { tried: 1, toTry: 2 } }),
    'POST /api/lists/l1/seen': () => noContent(),
    'GET /api/map/config': () => json(CONFIG),
    ...routes,
  });
const main = () => within(screen.getByRole('main'));
const region = () => screen.findByRole('region', { name: 'Mappa di Noi due' });
const CARD = 'Luoghi scelti sulla mappa';

describe('Map of a shared list', () => {
  it('takes the place of the rows and of the two actions; Back closes it', async () => {
    api();
    openAt('/liste/l1');
    await screen.findByRole('link', { name: 'Forno Spighe' });
    await userEvent.click(main().getByRole('button', { name: 'Mappa' }));
    await region();
    expect(window.location.search).toBe('?vista=mappa');
    expect(main().queryByRole('link', { name: 'Aggiungi luoghi' })).not.toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Invita' })).not.toBeInTheDocument();
    expect(main().queryByRole('link', { name: 'Forno Spighe' })).not.toBeInTheDocument();
    expect(main().getByRole('button', { name: 'Dove mangio stasera?' })).toBeInTheDocument();
    expect(main().getByText('1 senza posizione')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Osteria Nuova, Da provare' })).toBeInTheDocument();
    expect(main().getByRole('button', { name: 'Pizzeria Luna, Provato' })).toBeInTheDocument();
    const pins = document.querySelectorAll('.places-pin');
    expect(pins).toHaveLength(2);
    expect(document.querySelectorAll('.places-pin.is-visited')).toHaveLength(1);

    act(() => window.history.back());
    expect(await screen.findByRole('link', { name: 'Forno Spighe' })).toBeInTheDocument();
    expect(main().queryByRole('region', { name: 'Mappa di Noi due' })).not.toBeInTheDocument();
    expect(main().getByRole('link', { name: 'Aggiungi luoghi' })).toBeInTheDocument();

    // And the button that opened it closes it too.
    await userEvent.click(main().getByRole('button', { name: 'Mappa' }));
    await region();
    await userEvent.click(main().getByRole('button', { name: 'Elenco' }));
    expect(window.location.search).toBe('');
  });

  it('a pin shows the row of its place, with the opinions; coming back finds it chosen', async () => {
    api(PLACES, { 'GET /api/lists/l1/places/r2': () => json(placeDetail({ id: 'r2', name: 'Pizzeria Luna' })) });
    openAt('/liste/l1?vista=mappa');
    await userEvent.click(await screen.findByRole('button', { name: 'Pizzeria Luna, Provato' }));
    let card = await screen.findByRole('group', { name: CARD });
    const link = within(card).getByRole('link', { name: 'Pizzeria Luna' });
    expect(link).toHaveAttribute('href', '/liste/l1/luoghi/r2');
    expect(link).toHaveFocus();
    expect(within(card).getByText('Voto di Marta: 4')).toBeInTheDocument();

    await userEvent.click(link);
    await screen.findByRole('heading', { level: 1, name: 'Pizzeria Luna' });
    act(() => window.history.back());
    card = await screen.findByRole('group', { name: CARD });
    expect(within(card).getByRole('link', { name: 'Pizzeria Luna' })).toBeInTheDocument();
  });

  it.each(['{Enter}', ' '])('a pin opens from the keyboard too (%s)', async (key) => {
    api();
    openAt('/liste/l1?vista=mappa');
    const marker = await screen.findByRole('button', { name: 'Pizzeria Luna, Provato' });
    act(() => marker.focus());
    await userEvent.keyboard(key);
    const card = await screen.findByRole('group', { name: CARD });
    expect(within(card).getByRole('link', { name: 'Pizzeria Luna' })).toHaveFocus();
    expect(window.location.pathname).toBe('/liste/l1');
  });

  it('speaks the language of the account', async () => {
    api(PLACES, { 'GET /api/auth/me': () => json({ ...ME, locale: 'en' }) });
    openAt('/liste/l1?vista=mappa');
    expect(await screen.findByRole('button', { name: 'Pizzeria Luna, Tried' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Map of Noi due' })).toBeInTheDocument();
  });

  it('keeps the card of a new place marked as new', async () => {
    api();
    openAt('/liste/l1?vista=mappa');
    await userEvent.click(await screen.findByRole('button', { name: 'Osteria Nuova, Da provare' }));
    expect(within(await screen.findByRole('group', { name: CARD })).getByText('nuovo')).toBeInTheDocument();
  });

  it('shows the places of the state in force, and keeps the map when the state changes', async () => {
    api();
    openAt('/liste/l1?vista=mappa&stato=provati');
    await region();
    expect(await screen.findByRole('button', { name: 'Pizzeria Luna, Provato' })).toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Osteria Nuova, Da provare' })).not.toBeInTheDocument();
    expect(main().queryByText(/senza posizione/)).not.toBeInTheDocument();
    await userEvent.click(main().getByRole('radio', { name: /Da provare/ }));
    expect(new URLSearchParams(window.location.search).get('vista')).toBe('mappa');
    expect(await screen.findByRole('button', { name: 'Osteria Nuova, Da provare' })).toBeInTheDocument();
    expect(main().getByText('1 senza posizione')).toBeInTheDocument();
  });

  it('explains a map with nothing on it, and a state with no places', async () => {
    api([row({ id: 'r3', name: 'Forno Spighe' })]);
    openAt('/liste/l1?vista=mappa');
    expect(await screen.findByText('Niente da mostrare sulla mappa')).toBeInTheDocument();
    expect(main().getByText(/tocca Modifica i dati/)).toBeInTheDocument();
    await userEvent.click(main().getByRole('radio', { name: /Provati/ }));
    expect(main().getByText('Nessun luogo provato, per ora.')).toBeInTheDocument();
  });

  it('can try again when the map settings do not load', async () => {
    let fail = true;
    const config = () => (fail ? apiError(500, 'internal') : json(CONFIG));
    api(PLACES, { 'GET /api/map/config': config });
    openAt('/liste/l1?vista=mappa');
    expect(await screen.findByText('Non riesco a caricare la mappa.', {}, { timeout: 8000 })).toBeInTheDocument();
    fail = false;
    await userEvent.click(main().getByRole('button', { name: 'Riprova' }));
    await waitFor(async () => expect(await region()).toBeInTheDocument());
  });
});
