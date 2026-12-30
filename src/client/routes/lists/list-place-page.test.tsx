import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initI18n } from '../../i18n';
import { apiError, bodyOf, calls, json, mockApi, noContent, openAt, type Handler } from '../../test/harness';
import { CIBO, DETAIL, MARIO, MARTA, PIZZERIA, PLACES, placeDetail, reset } from '../../test/lists';

beforeAll(async () => {
  initI18n('it');
  // The lazy chunk, loaded once here: its first import would eat the time of the first test.
  await import('.');
}, 60_000);
afterEach(reset);

const photo = { id: 'f1', url: '/api/photos/f1', thumbUrl: '/api/photos/f1?size=thumb', width: 4, height: 3 };
const OPINIONS = [
  {
    person: MARIO,
    rating: 4.5,
    visits: [
      { id: 'v1', visitedOn: '2026-11-02', rating: 5, review: 'Ottima pizza', photos: [photo] },
      { id: 'v2', visitedOn: null, rating: 4, review: null, photos: [] },
    ],
  },
  { person: MARTA, rating: 3, visits: [{ id: 'v3', visitedOn: null, rating: 3, review: null, photos: [] }] },
];

const api = (place: Parameters<typeof placeDetail>[0] = {}, routes: Record<string, Handler> = {}) =>
  mockApi({
    'GET /api/lists/l1': () => json(DETAIL),
    'GET /api/lists/l1/places': () => json(PLACES),
    'POST /api/lists/l1/seen': () => noContent(),
    'GET /api/lists/l1/places/r1': () => json(placeDetail(place)),
    ...routes,
  });
const open = async () => {
  openAt('/liste/l1/luoghi/r1');
  await screen.findByRole('heading', { level: 1, name: 'Osteria Nuova' });
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });

describe('A place of a list', () => {
  it('shows contacts and the opinions, with reviews and photos', async () => {
    api({
      phone: '+39 081 1234567',
      website: 'https://osteria.test',
      mapUrl: 'https://maps.test/x',
      opinions: OPINIONS,
    });
    await open();
    expect(screen.getByRole('link', { name: /^Mappa/ })).toHaveAttribute('href');
    expect(screen.getByRole('link', { name: 'Chiama' })).toHaveAttribute('href', 'tel:+390811234567');
    expect(screen.getByRole('link', { name: /^Sito/ })).toHaveAttribute('href', 'https://osteria.test');
    expect(screen.getByRole('link', { name: /Apri il link della mappa/ })).toHaveAttribute(
      'href',
      'https://maps.test/x',
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Tu' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Marta' })).toBeInTheDocument();
    expect(screen.getByText('Ottima pizza')).toBeInTheDocument();
    expect(screen.getByText('Aggiunto da Marta')).toBeInTheDocument();
    await userEvent.click(button(/1/));
    const viewer = await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(viewer).not.toBeInTheDocument());
  });

  it('says "you" for what I added', async () => {
    api({ addedBy: MARIO });
    await open();
    expect(screen.getByText('Aggiunto da te')).toBeInTheDocument();
  });

  it('saves it among my places with its subcategory, then offers to open mine', async () => {
    let mine: string | null = null;
    const fetchMock = api(
      {},
      {
        'GET /api/lists/l1/places/r1': () => json(placeDetail({ myPlaceId: mine })),
        'POST /api/lists/l1/places/r1/save': () => {
          mine = 'p7';
          return json({ placeId: 'p7' });
        },
      },
    );
    await open();
    expect(screen.getByText('Nessuna opinione ancora')).toBeInTheDocument();
    await userEvent.click(button('Salva tra i tuoi'));
    const link = await screen.findByRole('link', { name: 'Apri la tua scheda' });
    expect(link).toHaveAttribute('href', '/luoghi/p7');
    await waitFor(() => expect(link).toHaveFocus());
    expect(bodyOf(calls(fetchMock, 'POST', '/api/lists/l1/places/r1/save')[0]![1])).toEqual({});
  });

  it('asks for a subcategory when the common one is generic', async () => {
    const fetchMock = api({ categoryId: CIBO }, { 'POST /api/lists/l1/places/r1/save': () => json({ placeId: 'p7' }) });
    await open();
    await userEvent.click(button('Salva tra i tuoi'));
    const dialog = await screen.findByRole('dialog', { name: 'Salva tra i tuoi' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salva' }));
    expect(await within(dialog).findByText('Scegli una categoria.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/lists/l1/places/r1/save')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Categoria/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Pizzeria/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Osteria Nuova salvato tra i tuoi')).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'POST', '/api/lists/l1/places/r1/save')[0]![1])).toEqual({ categoryId: PIZZERIA });
  });

  it('asks for the subcategory when the server refuses the one of the list, and reports other errors', async () => {
    let n = 0;
    api(
      {},
      {
        'POST /api/lists/l1/places/r1/save': () => {
          n += 1;
          return n === 1
            ? apiError(500, 'internal')
            : apiError(400, 'validation', { categoryId: 'places.errors.category_required' });
        },
      },
    );
    await open();
    await userEvent.click(button('Salva tra i tuoi'));
    await waitFor(() => expect(n).toBe(1));
    await userEvent.click(button('Salva tra i tuoi'));
    const dialog = await screen.findByRole('dialog', { name: 'Salva tra i tuoi' });
    expect(within(dialog).getByRole('combobox', { name: /Categoria/ })).toHaveAttribute('aria-invalid', 'true');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it('marks it as visited in one step', async () => {
    let mine: string | null = null;
    let fail = true;
    const fetchMock = api(
      { categoryId: CIBO },
      {
        'GET /api/lists/l1/places/r1': () => json(placeDetail({ categoryId: CIBO, myPlaceId: mine })),
        'POST /api/lists/l1/places/r1/visit': () => {
          if (fail) {
            fail = false;
            return apiError(400, 'validation', {
              categoryId: 'places.errors.category_required',
              'visit.rating': 'visits.errors.rating_required',
            });
          }
          mine = 'p7';
          return json({ placeId: 'p7', visitId: 'v9' }, 201);
        },
      },
    );
    await open();
    await userEvent.click(button('Segna come visitato'));
    const dialog = await screen.findByRole('dialog');
    const save = () => within(dialog).getByRole('button', { name: 'Spunta!' });
    within(dialog).getByRole('slider').focus();
    await userEvent.keyboard('{End}{ArrowLeft}{ArrowLeft}');
    await userEvent.click(save());
    expect(calls(fetchMock, 'POST', '/api/lists/l1/places/r1/visit')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Categoria/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Pizzeria/ }));
    await userEvent.click(save());
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/lists/l1/places/r1/visit')).toHaveLength(1));
    await userEvent.click(save());
    const link = await screen.findByRole('link', { name: 'Apri la tua scheda' });
    await waitFor(() => expect(link).toHaveFocus());
    expect(bodyOf(calls(fetchMock, 'POST', '/api/lists/l1/places/r1/visit')[1]![1])).toMatchObject({
      categoryId: PIZZERIA,
      visit: { rating: 4 },
    });
  });

  it('gives the focus back to the button when the visit is cancelled', async () => {
    api();
    await open();
    await userEvent.click(button('Segna come visitato'));
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(button('Segna come visitato')).toHaveFocus());
  });

  it('suggests linking the place I already have', async () => {
    let linked = false;
    let fail = true;
    api(
      {},
      {
        'GET /api/lists/l1/places/r1': () =>
          json(
            placeDetail(
              linked ? { myPlaceId: 'p3' } : { suggestion: { placeId: 'p3', name: 'Osteria nuova', city: 'Napoli' } },
            ),
          ),
        'PUT /api/lists/l1/places/r1/link': () => {
          if (fail) {
            fail = false;
            return apiError(409, 'list_place_linked');
          }
          linked = true;
          return json(placeDetail({ myPlaceId: 'p3' }));
        },
      },
    );
    await open();
    expect(screen.getByText('Hai già Osteria nuova, Napoli tra i tuoi luoghi.')).toBeInTheDocument();
    await userEvent.click(button('Collega il tuo'));
    await waitFor(() => expect(button('Collega il tuo')).toBeEnabled());
    await userEvent.click(button('Collega il tuo'));
    expect(await screen.findByRole('link', { name: 'Apri la tua scheda' })).toHaveAttribute('href', '/luoghi/p3');
  });

  it('turns my opinions on from the place too', async () => {
    const fetchMock = api({}, { 'PUT /api/lists/l1/sharing': () => noContent() });
    await open();
    await userEvent.click(screen.getByRole('switch', { name: 'Mostra le tue opinioni in Noi due' }));
    await waitFor(() => expect(calls(fetchMock, 'PUT', '/api/lists/l1/sharing')).toHaveLength(1));
  });

  it('takes it out of the list and puts it back with "Annulla"', async () => {
    let restore = 0;
    let removed = false;
    api(
      {},
      {
        'DELETE /api/lists/l1/places/r1': () => {
          if (!removed) {
            removed = true;
            return noContent();
          }
          return apiError(500, 'internal');
        },
        'POST /api/lists/l1/places/r1/restore': () => {
          restore += 1;
          return restore === 1 ? apiError(500, 'internal') : noContent();
        },
      },
    );
    await open();
    await userEvent.click(button('Togli dalla lista'));
    expect(await screen.findByText('Osteria Nuova tolto dalla lista')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/liste/l1');
    await userEvent.click(button('Annulla'));
    await userEvent.click(await screen.findByRole('button', { name: 'Riprova' }));
    expect(await screen.findByText('Osteria Nuova di nuovo nella lista')).toBeInTheDocument();
  });

  it('says when removing fails', async () => {
    api({}, { 'DELETE /api/lists/l1/places/r1': () => apiError(404, 'not_found') });
    await open();
    await userEvent.click(button('Togli dalla lista'));
    expect(await screen.findByText('Non trovato: forse è stato eliminato.')).toBeInTheDocument();
  });

  it('edits the common data', async () => {
    let name = 'Osteria Nuova';
    const fetchMock = api(
      {},
      {
        'GET /api/lists/l1/places/r1': () => json(placeDetail({ name })),
        'PUT /api/lists/l1/places/r1': () => {
          name = 'Osteria Vecchia';
          return json(placeDetail({ name }));
        },
      },
    );
    await open();
    await userEvent.click(screen.getByRole('link', { name: 'Modifica i dati' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Modifica il luogo' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    await userEvent.click(await screen.findByRole('link', { name: 'Modifica i dati' }));
    const input = await screen.findByRole('textbox', { name: /^Nome/ });
    expect(input).toHaveValue('Osteria Nuova');
    await userEvent.clear(input);
    await userEvent.type(input, 'Osteria Vecchia');
    await userEvent.click(screen.getByRole('button', { name: 'Salva' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Osteria Vecchia' })).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'PUT', '/api/lists/l1/places/r1')[0]![1])).toMatchObject({
      name: 'Osteria Vecchia',
      address: 'Via del Faro 8',
    });
  });

  it.each([
    ['/liste/l1/luoghi/r1', 'Questo luogo non è più nella lista.'],
    ['/liste/l1/luoghi/r1/modifica', 'Lista non disponibile'],
  ])('a removed place at %s', async (path, text) => {
    api({}, { 'GET /api/lists/l1/places/r1': () => apiError(404, 'not_found') });
    openAt(path);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('a list that is gone', async () => {
    api({}, { 'GET /api/lists/l1': () => apiError(404, 'not_found') });
    openAt('/liste/l1/luoghi/r1');
    expect(await screen.findByRole('heading', { name: 'Lista non disponibile' })).toBeInTheDocument();
  });

  it.each(['/liste/l1/luoghi/r1', '/liste/l1/luoghi/r1/modifica'])(
    'offers to try again at %s',
    async (path) => {
      let fail = true;
      api({}, { 'GET /api/lists/l1/places/r1': () => (fail ? apiError(500, 'internal') : json(placeDetail())) });
      openAt(path);
      const retry = await screen.findByRole('button', { name: 'Riprova' }, { timeout: 8000 });
      fail = false;
      await userEvent.click(retry);
      expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    },
    15_000,
  );
});
