/** The shared lists without a connection: what is read from the copy, and what the others' opinions become. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { VERSION_HEADER } from '@shared/constants';
import type { OfflineList, OfflineListPlace } from '@shared/offline';
import { initI18n } from '../../i18n';
import { resetOfflineForTests } from '../../lib/offline';
import {
  CATEGORIES,
  calls,
  json,
  ME,
  mockApi,
  noContent,
  openAt,
  PLACE,
  VISIT,
  visitedPlace,
} from '../../test/harness';
import type { Handler } from '../../test/harness';
import { DETAIL, MARIO, MARTA, PLACES, placeDetail, reset } from '../../test/lists';

beforeAll(async () => {
  initI18n('it');
  await import('.');
}, 60_000);

const NOTE = 'Senza rete vedi solo le tue opinioni. Quelle degli altri tornano con la connessione.';
const main = () => within(screen.getByRole('main'));

/** My place for the row "Pizzeria Luna". */
const MINE = visitedPlace([{ ...VISIT, rating: 5, review: 'La mia recensione' }], { ...PLACE, name: 'Pizzeria Luna' });

const copyRows: OfflineListPlace[] = PLACES.items.map(({ isNew: _, tried: __, opinions: ___, ...p }) => p);
const copyList = (over: Partial<OfflineList> = {}): OfflineList => ({
  id: 'l1',
  name: 'Noi due',
  isOwner: true,
  shareOpinions: true,
  members: [MARIO, MARTA],
  places: copyRows,
  ...over,
});

let copy: string | undefined;
let down: boolean;
const fakeCache = {
  match: async () => (copy === undefined ? undefined : new Response(copy)),
  put: async () => undefined,
  delete: async () => true,
  keys: async () => [],
};

/** The device has the copy (with these lists, or none as written by 1.12). */
function keepCopy(lists: OfflineList[] | null = [copyList()]) {
  copy = JSON.stringify({
    me: ME,
    categories: { categories: CATEGORIES },
    places: [{ version: '1', place: MINE }],
    ...(lists && { lists: { syncedAt: Date.now(), items: lists.map((list) => ({ version: '1', list })) } }),
  });
  localStorage.setItem('spuntino:offline', JSON.stringify({ user: ME.id, syncedAt: Date.now(), wipedAt: 0 }));
  resetOfflineForTests();
}

function api(routes: Record<string, Handler> = {}) {
  const mock = mockApi({
    'GET /api/lists': () =>
      json({
        lists: [
          {
            id: 'l1',
            name: 'Noi due',
            isOwner: true,
            members: [MARIO, MARTA],
            placeCount: 3,
            triedCount: 2,
            newCount: 1,
          },
        ],
        invites: [
          {
            id: 'i1',
            listName: 'Invito',
            from: MARTA,
            memberCount: 1,
            placeCount: 1,
            expiresAt: '2027-01-01T00:00:00.000Z',
          },
        ],
      }),
    'GET /api/lists/l1': () => json(DETAIL),
    'GET /api/lists/l1/places': () => json(PLACES),
    'GET /api/lists/l1/places/r2': () =>
      json(
        placeDetail({
          id: 'r2',
          name: 'Pizzeria Luna',
          tried: true,
          myPlaceId: 'p1',
          opinions: [
            { person: MARIO, rating: 5, visits: [] },
            {
              person: MARTA,
              rating: 4,
              visits: [{ id: 'v9', visitedOn: null, rating: 4, review: 'Recensione di Marta', photos: [] }],
            },
          ],
        }),
      ),
    'POST /api/lists/l1/seen': () => noContent(),
    'GET /api/auth/config': () => new Response('{}', { headers: { [VERSION_HEADER]: 'x' } }),
    ...routes,
  });
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) =>
    down ? Promise.reject(new TypeError('Failed to fetch')) : mock(input, init),
  );
  return mock;
}

/** The browser loses or finds the connection while the app is open. */
function connection(online: boolean) {
  down = !online;
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
  act(() => void window.dispatchEvent(new Event(online ? 'online' : 'offline')));
}

beforeEach(() => {
  down = false;
  copy = undefined;
  localStorage.clear();
  vi.stubGlobal('caches', { open: async () => fakeCache, delete: async () => true });
  resetOfflineForTests();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
  localStorage.clear();
  resetOfflineForTests();
});

/** Opens the app with no server: everything comes from the copy. */
function openOffline(path: string) {
  down = true;
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  openAt(path);
}

describe('A shared list without a connection', () => {
  it('shows the places and only my opinions, and nothing to change', async () => {
    keepCopy();
    api();
    openOffline('/liste/l1?stato=provati&vista=mappa');
    expect(await screen.findByRole('link', { name: 'Osteria Nuova' })).toBeInTheDocument();
    // The state in the address is ignored, and the map is not there.
    expect(main().getByRole('link', { name: 'Forno Spighe' })).toBeInTheDocument();
    expect(main().queryByRole('radio')).not.toBeInTheDocument();
    expect(main().getByText(NOTE)).toBeInTheDocument();
    expect(main().getByText('Il tuo voto: 5')).toBeInTheDocument();
    expect(main().queryByText('Voto di Marta: 4')).not.toBeInTheDocument();
    expect(main().queryByText('Nessuna opinione ancora')).not.toBeInTheDocument();
    expect(main().queryByText('nuovo')).not.toBeInTheDocument();
    expect(main().getByRole('link', { name: 'Aggiungi luoghi' })).toHaveAttribute('aria-disabled', 'true');
    expect(main().getByRole('button', { name: 'Invita' })).toHaveAttribute('aria-disabled', 'true');
    expect(main().getByRole('button', { name: 'Mappa' })).toHaveAttribute('aria-disabled', 'true');

    await userEvent.click(main().getByRole('button', { name: 'Altre azioni per la lista' }));
    for (const name of ['Rinomina', 'Esci dalla lista', 'Elimina la lista']) {
      expect(await screen.findByRole('menuitem', { name })).toHaveAttribute('aria-disabled', 'true');
    }
    fireEvent.click(screen.getByRole('menuitem', { name: 'Elimina la lista' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    // Who is in it can be read; nothing in there can be changed.
    await userEvent.click(screen.getByRole('menuitem', { name: 'Persone e opinioni' }));
    const sheet = within(await screen.findByRole('dialog'));
    expect(sheet.getByRole('button', { name: 'Invita' })).toHaveAttribute('aria-disabled', 'true');
    expect(sheet.getByRole('button', { name: 'Crea il link' })).toHaveAttribute('aria-disabled', 'true');
    expect(sheet.getByRole('button', { name: 'Togli Marta' })).toHaveAttribute('aria-disabled', 'true');
    const share = sheet.getByRole('switch');
    expect(share).toBeChecked();
    expect(share).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(share);
    expect(share).toBeChecked();
  });

  it('lets the dice pick among all the places', async () => {
    keepCopy();
    api();
    openOffline('/liste/l1');
    await screen.findByRole('link', { name: 'Osteria Nuova' });
    await userEvent.click(main().getByRole('button', { name: 'Dove mangio stasera?' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.queryByRole('radio')).not.toBeInTheDocument();
    expect(dialog.getByRole('link', { name: /Portami lì/ })).toHaveAttribute('aria-disabled', 'true');
    const seen = new Set<string>();
    for (let i = 0; i < 30 && seen.size < 3; i++) {
      seen.add(dialog.getByRole('link', { name: 'Apri la scheda' }).getAttribute('href')!);
      await userEvent.click(dialog.getByRole('button', { name: 'Un altro' }));
    }
    expect(seen.size).toBe(3);
  });

  it('on a place page shows my opinion and disables the changes', async () => {
    keepCopy();
    api();
    openOffline('/liste/l1/luoghi/r2');
    expect(await screen.findByRole('heading', { level: 1, name: 'Pizzeria Luna' })).toBeInTheDocument();
    expect(main().getByText(NOTE)).toBeInTheDocument();
    expect(main().getByText('La mia recensione')).toBeInTheDocument();
    expect(main().getByRole('link', { name: 'Apri la tua scheda' })).not.toHaveAttribute('aria-disabled');
    expect(main().getByRole('link', { name: 'Modifica i dati' })).toHaveAttribute('aria-disabled', 'true');
    expect(main().getByRole('button', { name: 'Togli dalla lista' })).toHaveAttribute('aria-disabled', 'true');
    expect(main().getByRole('switch')).toHaveAttribute('aria-disabled', 'true');
  });

  it('on a place I have not been to says nothing about opinions, unless I am alone in the list', async () => {
    keepCopy();
    api();
    openOffline('/liste/l1/luoghi/r1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Osteria Nuova' })).toBeInTheDocument();
    expect(main().queryByText('Nessuna opinione ancora')).not.toBeInTheDocument();
    for (const name of ['Salva tra i tuoi', 'Segna come visitato']) {
      expect(main().getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
    }
  });

  it('alone in a list there is nothing left out to tell about', async () => {
    keepCopy([copyList({ members: [MARIO] })]);
    api();
    openOffline('/liste/l1/luoghi/r1');
    expect(await screen.findByText('Nessuna opinione ancora')).toBeInTheDocument();
    expect(main().queryByText(NOTE)).not.toBeInTheDocument();
  });

  it('lists my lists, without invites, news or counts of tried places', async () => {
    keepCopy();
    api();
    openOffline('/liste');
    expect(await screen.findByRole('link', { name: 'Noi due' })).toBeInTheDocument();
    expect(main().getByText('3 luoghi')).toBeInTheDocument();
    expect(main().queryByText(/provat/)).not.toBeInTheDocument();
    expect(main().getByRole('button', { name: 'Nuova lista' })).toHaveAttribute('aria-disabled', 'true');
  });

  it.each(['/liste', '/liste/l1', '/liste/l1/luoghi/r1'])(
    'with a copy made by 1.12, %s needs the connection',
    async (path) => {
      keepCopy(null);
      api();
      openOffline(path);
      expect(await screen.findByRole('heading', { name: 'Qui serve la connessione' }, { timeout: 4000 })).toBeVisible();
    },
  );

  it('a list not in the copy needs the connection, it is not gone', async () => {
    keepCopy();
    api();
    openOffline('/liste/l9');
    expect(await screen.findByRole('heading', { name: 'Qui serve la connessione' }, { timeout: 4000 })).toBeVisible();
  });
});

describe('When the connection goes and comes back', () => {
  it('takes the others off the rows at once, marks nothing as seen, and gives them back', async () => {
    keepCopy();
    api();
    openAt('/liste/l1');
    expect(await screen.findByText('Voto di Marta: 4')).toBeInTheDocument();
    expect(main().getByRole('radio', { name: /Provati/ })).toBeInTheDocument();
    connection(false);
    expect(main().queryByText('Voto di Marta: 4')).not.toBeInTheDocument();
    expect(main().queryByRole('radio')).not.toBeInTheDocument();
    expect(main().queryByText('nuovo')).not.toBeInTheDocument();
    expect(main().getByText(NOTE)).toBeInTheDocument();
    connection(true);
    expect(await screen.findByText('Voto di Marta: 4')).toBeInTheDocument();
  });

  it('takes them out of the open dice too, and follows the place when they are back', async () => {
    keepCopy();
    api({
      // Only the place with two opinions, so that it is the one drawn.
      'GET /api/lists/l1/places': () => json({ items: [PLACES.items[1]], counts: { tried: 1, toTry: 0 } }),
    });
    openAt('/liste/l1');
    await screen.findByRole('link', { name: 'Pizzeria Luna' });
    await userEvent.click(main().getByRole('button', { name: 'Dove mangio stasera?' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Voto di Marta: 4')).toBeInTheDocument();
    connection(false);
    expect(dialog.queryByText('Voto di Marta: 4')).not.toBeInTheDocument();
    expect(dialog.getByText('Il tuo voto: 5')).toBeInTheDocument();
    expect(dialog.queryByRole('radio')).not.toBeInTheDocument();
    connection(true);
    expect(await dialog.findByText('Voto di Marta: 4')).toBeInTheDocument();
    expect(dialog.getByRole('radio', { name: 'Provati' })).toBeChecked();
  });

  it('takes the others off a place page', async () => {
    keepCopy();
    api();
    openAt('/liste/l1/luoghi/r2');
    expect(await screen.findByText('Recensione di Marta')).toBeInTheDocument();
    connection(false);
    expect(main().queryByText('Recensione di Marta')).not.toBeInTheDocument();
    expect(main().getByText(NOTE)).toBeInTheDocument();
    connection(true);
    expect(await screen.findByText('Recensione di Marta')).toBeInTheDocument();
  });

  it('never fills the edit form from the copy', async () => {
    keepCopy();
    let release: (() => void) | undefined;
    api({
      'GET /api/lists/l1/places/r2': () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(json(placeDetail({ id: 'r2', name: 'Pizzeria Nuova' })));
        }),
    });
    openOffline('/liste/l1/luoghi/r2');
    await screen.findByRole('heading', { name: 'Pizzeria Luna' });
    connection(true);
    // Back online, the server has not answered yet.
    const edit = () => screen.getByRole('link', { name: 'Modifica i dati' });
    await waitFor(() => expect(edit()).not.toHaveAttribute('aria-disabled'));
    await userEvent.click(edit());
    // In the page: the shell has a status region of its own.
    await main().findByRole('status');
    await waitFor(() => expect(release).toBeDefined());
    expect(main().queryByDisplayValue('Pizzeria Luna')).not.toBeInTheDocument();
    act(() => release!());
    expect(await screen.findByDisplayValue('Pizzeria Nuova')).toBeInTheDocument();
  });

  it('takes the news and the counts off the index', async () => {
    keepCopy();
    api();
    openAt('/liste');
    expect(await screen.findByText('1 nuovo')).toBeInTheDocument();
    connection(false);
    expect(main().queryByText('1 nuovo')).not.toBeInTheDocument();
    expect(main().queryByText(/provati/)).not.toBeInTheDocument();
    expect(main().queryByRole('button', { name: /Accetta/ })).not.toBeInTheDocument();
  });

  it('marks as seen only once the server has answered again, not what came from the copy', async () => {
    keepCopy();
    let release: (() => void) | undefined;
    const mock = api({
      'GET /api/lists/l1/places': () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(json(PLACES));
        }),
    });
    openOffline('/liste/l1');
    await screen.findByRole('link', { name: 'Osteria Nuova' });
    connection(true);
    // The server is being asked again: the screen still has the copy.
    await waitFor(() => expect(release).toBeDefined());
    expect(main().getByText(NOTE)).toBeInTheDocument();
    expect(calls(mock, 'POST', '/api/lists/l1/seen')).toHaveLength(0);
    act(() => release!());
    await waitFor(() => expect(calls(mock, 'POST', '/api/lists/l1/seen')).toHaveLength(1));
    expect(await screen.findByText('Voto di Marta: 4')).toBeInTheDocument();
    expect(main().getByText('nuovo')).toBeInTheDocument();
  });
});
