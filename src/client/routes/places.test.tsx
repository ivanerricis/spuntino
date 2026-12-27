import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import type { PlaceDto } from '@shared/places';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n, { initI18n } from '../i18n';
import { getPreferences, resetPreferences, setPreferences } from '../lib/preferences';
import {
  PLACE,
  VISIT,
  apiError,
  bodyOf,
  calls,
  json,
  mockApi,
  noContent,
  openAt,
  summary,
  visitedPlace,
} from '../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  // Toasts live outside the rendered tree: clear them so they don't leak into the next test.
  act(() => void toast.dismiss());
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetPreferences();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

const VISITED: PlaceDto = visitedPlace(
  [{ ...VISIT, id: 'v2', placeId: 'p2', visitedOn: '2026-11-02', rating: 4, review: 'Pistacchio top' }],
  { ...PLACE, id: 'p2', name: 'Gelateria Fantasia', categoryId: '0193a000-0000-7000-8000-000000000003' },
);
/** A touch swipe on `el`, from x=200 by `dx` pixels (jsdom has no PointerEvent: a MouseEvent with pointerType). */
function swipe(el: Element, dx: number) {
  const fire = (type: string, x: number) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 100 });
    Object.defineProperties(e, { pointerType: { value: 'touch' }, pointerId: { value: 1 } });
    fireEvent(el, e);
  };
  fire('pointerdown', 200);
  fire('pointermove', 200 + dx / 2);
  fire('pointermove', 200 + dx);
  fire('pointerup', 200 + dx);
}

const list = (items: PlaceDto[], counts = { toVisit: 1, visited: 1 }) =>
  json({ items: items.map(summary), total: items.length, counts });

describe('Swipe on touch screens', () => {
  it('swiping a row right opens the tick-off dialog, left moves it to the trash with Undo', async () => {
    const fetchMock = mockApi({
      'GET /api/places': () => list([PLACE]),
      'DELETE /api/places/p1': () => noContent(),
      'POST /api/places/p1/restore': () => json(PLACE),
    });
    openAt('/');
    const name = await screen.findByText('Da Michele');
    swipe(name, 150);
    const dialog = await screen.findByRole('dialog', { name: "Com'è andata?" });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    swipe(screen.getByText('Da Michele'), -150);
    expect(await screen.findByText('Da Michele spostato nel cestino')).toBeInTheDocument();
    expect(calls(fetchMock, 'DELETE', '/api/places/p1')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/places/p1/restore')).toHaveLength(1));
  });

  it('a short or vertical movement does nothing, and a mouse drag is never a swipe', async () => {
    const fetchMock = mockApi({ 'GET /api/places': () => list([PLACE]) });
    openAt('/');
    const name = await screen.findByText('Da Michele');
    swipe(name, 5);
    const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100 });
    Object.defineProperty(down, 'pointerType', { value: 'mouse' });
    fireEvent(name, down);
    fireEvent(name, new MouseEvent('pointermove', { bubbles: true, clientX: 0, clientY: 100 }));
    fireEvent(name, new MouseEvent('pointerup', { bubbles: true, clientX: 0, clientY: 100 }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls(fetchMock, 'DELETE', '/api/places/p1')).toHaveLength(0);
  });

  it('a visited place has no swipe to tick off', async () => {
    const fetchMock = mockApi({ 'GET /api/places': () => list([VISITED]) });
    openAt('/');
    swipe(await screen.findByText('Gelateria Fantasia'), 150);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/places/p2/visits')).toHaveLength(0);
  });
});

describe('Photo viewer', () => {
  const photos = [1, 2].map((n) => ({
    id: `ph${n}`,
    width: 800,
    height: 600,
    url: `/api/photos/ph${n}`,
    thumbUrl: `/api/photos/ph${n}?size=thumb`,
  }));

  it('shows the photos as a carousel with dots, one photo focusable at a time', async () => {
    mockApi({ 'GET /api/places/p2': () => json({ ...VISITED, photos }) });
    openAt('/luoghi/p2');
    const first = await screen.findByRole('button', { name: 'Apri la foto 1 a schermo intero' });
    const second = screen.getByRole('button', { name: 'Apri la foto 2 a schermo intero' });
    expect(first.closest('li')).not.toHaveAttribute('inert');
    expect(second.closest('li')).toHaveAttribute('inert');
    expect(screen.getByRole('button', { name: 'Mostra la foto 1' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'Foto precedente' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Mostra la foto 2' }));
    expect(screen.getByRole('button', { name: 'Mostra la foto 2' })).toHaveAttribute('aria-current', 'true');
    expect(second.closest('li')).not.toHaveAttribute('inert');
    expect(screen.getByText('2 di 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Foto successiva' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Foto precedente' }));
    expect(screen.getByText('1 di 2')).toBeInTheDocument();
  });

  it('opens the photo showing full screen, and gives it focus back on close', async () => {
    mockApi({ 'GET /api/places/p2': () => json({ ...VISITED, photos }) });
    openAt('/luoghi/p2');
    await userEvent.click(await screen.findByRole('button', { name: 'Mostra la foto 2' }));
    await userEvent.click(screen.getByRole('button', { name: 'Apri la foto 2 a schermo intero' }));
    const viewer = await screen.findByRole('dialog', { name: 'Foto di Gelateria Fantasia' });
    expect(within(viewer).getAllByRole('img')).toHaveLength(2);
    expect(within(viewer).getByText('2 di 2')).toBeInTheDocument();
    expect(within(viewer).getByRole('button', { name: 'Foto successiva' })).toBeDisabled();

    await userEvent.keyboard('{ArrowLeft}');
    expect(within(viewer).getByText('1 di 2')).toBeInTheDocument();

    await userEvent.click(within(viewer).getByRole('button', { name: 'Chiudi' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const first = screen.getByRole('button', { name: 'Apri la foto 1 a schermo intero' });
    await waitFor(() => expect(first).toHaveFocus());
    expect(screen.getByRole('button', { name: 'Mostra la foto 1' })).toHaveAttribute('aria-current', 'true');
  });
});

describe('Places list', () => {
  it('shows the places with category, city and rating, and searches as you type', async () => {
    const fetchMock = mockApi({
      'GET /api/places': (_, url) => (url.searchParams.get('q') === 'gelat' ? list([VISITED]) : list([PLACE, VISITED])),
    });
    openAt('/');
    const card = (await screen.findByText('Da Michele')).closest('li')!;
    expect(within(card).getByText(/Pizzeria · Napoli/)).toBeInTheDocument();
    expect(screen.getByText('2 luoghi')).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: /voto/i })).toHaveAttribute('aria-valuetext', '4 stelle');

    await userEvent.type(screen.getByRole('searchbox'), 'gelat');
    await waitFor(() => expect(screen.queryByText('Da Michele')).not.toBeInTheDocument());
    expect(await screen.findByText('Gelateria Fantasia')).toBeInTheDocument();
    expect(window.location.search).toContain('q=gelat');
    expect(calls(fetchMock, 'GET', '/api/places').some(([u]) => u.includes('q=gelat'))).toBe(true);
  });

  it('ticks a place off from the list: rating required, then POST the visit', async () => {
    const visit = { ...VISIT, rating: 5 };
    const fetchMock = mockApi({
      'GET /api/places': () => list([PLACE]),
      'POST /api/places/p1/visits': () => json({ place: visitedPlace([visit]), visit }, 201),
    });
    openAt('/');
    await userEvent.click(await screen.findByRole('button', { name: 'Segna Da Michele come visitato' }));
    const dialog = await screen.findByRole('dialog', { name: "Com'è andata?" });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Spunta!' }));
    expect(await within(dialog).findByText('Dai un voto da 0,5 a 5 stelle.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/places/p1/visits')).toHaveLength(0);

    within(dialog).getByRole('slider').focus();
    await userEvent.keyboard('{End}');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Spunta!' }));
    expect(await screen.findByText('Da Michele spuntato!')).toBeInTheDocument();
    const [, init] = calls(fetchMock, 'POST', '/api/places/p1/visits')[0]!;
    expect(bodyOf(init)).toMatchObject({ rating: 5, review: '' });
  });

  it('the To visit page asks only for places to visit and shows an empty state', async () => {
    const fetchMock = mockApi({ 'GET /api/places': () => list([], { toVisit: 0, visited: 0 }) });
    openAt('/da-visitare');
    expect(await screen.findByRole('heading', { level: 1, name: 'Da visitare' })).toBeInTheDocument();
    await waitFor(() =>
      expect(calls(fetchMock, 'GET', '/api/places').some(([u]) => u.includes('status=to_visit'))).toBe(true),
    );
  });

  it('the view, chosen with the filters, lays the places out as photo cards in columns, remembered on this device', async () => {
    mockApi({ 'GET /api/places': () => list([PLACE, VISITED]) });
    openAt('/');
    await screen.findByText('Da Michele');
    const places = screen.getByRole('list', { name: 'I tuoi luoghi' });
    expect(places).toHaveClass('md:grid-cols-2');

    await userEvent.click(screen.getByRole('button', { name: 'Filtri' }));
    const sheet = within(await screen.findByRole('dialog', { name: 'Filtra e ordina' }));
    await userEvent.click(sheet.getByRole('combobox', { name: 'Vista' }));
    await userEvent.click(await screen.findByRole('option', { name: '3 colonne' }));
    // Nothing moves behind the sheet until it is confirmed.
    expect(getPreferences().listView).toBe('auto');
    await userEvent.click(sheet.getByRole('button', { name: 'Mostra i risultati' }));
    // At most 2 columns on phones, 3 from tablets up: the choice is a maximum.
    await waitFor(() => expect(places).toHaveClass('grid-cols-2', 'sm:grid-cols-3'));
    expect(within(places).getAllByRole('listitem')[0]!.querySelector('.aspect-4\\/3')).not.toBeNull();
    expect(getPreferences().listView).toBe('3');
  });

  it('the order chosen in Aspetto is the default, without a parameter in the URL', async () => {
    setPreferences({ sort: 'rating' });
    const fetchMock = mockApi({ 'GET /api/places': () => list([PLACE]) });
    openAt('/');
    await screen.findByText('Da Michele');
    expect(calls(fetchMock, 'GET', '/api/places').every(([u]) => u.includes('sort=rating'))).toBe(true);
    expect(window.location.search).not.toContain('ordine');

    // Another order goes into the URL; going back to the default removes it.
    await userEvent.click(screen.getByRole('button', { name: 'Filtri' }));
    const sheet = await screen.findByRole('dialog');
    await userEvent.click(within(sheet).getByRole('button', { name: /Azzera/ }));
    expect(within(sheet).getByRole('combobox', { name: 'Ordina per' })).toHaveTextContent('Voto');
  });

  it('a failed load offers a retry', async () => {
    let fail = true;
    mockApi({ 'GET /api/places': () => (fail ? apiError(500, 'internal') : list([PLACE])) });
    openAt('/');
    const retry = await screen.findByRole('button', { name: 'Riprova' }, { timeout: 4000 });
    fail = false;
    await userEvent.click(retry);
    expect(await screen.findByText('Da Michele')).toBeInTheDocument();
  });
});

describe('Places list: filters and paging', () => {
  it('a result tapped right after typing stays open', async () => {
    mockApi({ 'GET /api/places': () => list([PLACE]), 'GET /api/places/p1': () => json(PLACE) });
    openAt('/');
    const link = await screen.findByRole('link', { name: 'Da Michele' });
    vi.useFakeTimers();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'miche' } });
    // The page of the place is on its way (the address has changed, the list is still up) when the search would start.
    await act(async () => {
      link.click();
      await vi.advanceTimersByTimeAsync(300);
    });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByRole('heading', { name: 'Da Michele', level: 1 })).toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe('/luoghi/p1');
  });

  it('filters by category, city and rating, sorts, shows chips that remove a filter, and resets', async () => {
    const fetchMock = mockApi({ 'GET /api/places': () => list([PLACE, VISITED]) });
    openAt('/');
    await screen.findByText('Da Michele');
    await userEvent.click(screen.getByRole('radio', { name: /^Visitati/ }));
    expect(new URLSearchParams(window.location.search).get('stato')).toBe('visited');

    await userEvent.click(screen.getByRole('button', { name: 'Filtri' }));
    const sheet = await screen.findByRole('dialog', { name: 'Filtra e ordina' });
    await userEvent.click(within(sheet).getByRole('combobox', { name: 'Categoria' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Pizzeria' }));
    await userEvent.click(within(sheet).getByRole('combobox', { name: 'Città' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Napoli' }));
    await userEvent.click(within(sheet).getByRole('combobox', { name: 'Voto minimo' }));
    await userEvent.click(await screen.findByRole('option', { name: '4+ stelle' }));
    await userEvent.click(within(sheet).getByRole('combobox', { name: 'Ordina per' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Nome (A-Z)' }));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Mostra i risultati' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const params = new URLSearchParams(window.location.search);
    expect(Object.fromEntries(params)).toMatchObject({
      categoria: '0193a000-0000-7000-8000-000000000002',
      citta: 'Napoli',
      voto: '4',
      ordine: 'name',
    });
    const last = new URL(String(calls(fetchMock, 'GET', '/api/places').at(-1)![0]), 'http://localhost');
    expect(last.searchParams.get('city')).toBe('Napoli');

    const chips = screen.getByRole('list', { name: 'Filtri attivi' });
    expect(within(chips).getByText('Almeno 4 stelle')).toBeInTheDocument();
    await userEvent.click(within(chips).getByRole('button', { name: 'Togli il filtro Napoli' }));
    expect(new URLSearchParams(window.location.search).get('citta')).toBeNull();
    await userEvent.click(within(chips).getByRole('button', { name: 'Togli il filtro Almeno 4 stelle' }));
    expect(new URLSearchParams(window.location.search).get('voto')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: /^Filtri \(/ }));
    const again = await screen.findByRole('dialog', { name: 'Filtra e ordina' });
    await userEvent.click(within(again).getByRole('button', { name: 'Azzera i filtri' }));
    await userEvent.click(within(again).getByRole('button', { name: 'Mostra i risultati' }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Filtri attivi' })).not.toBeInTheDocument());
    expect(new URLSearchParams(window.location.search).get('categoria')).toBeNull();
    expect(new URLSearchParams(window.location.search).get('ordine')).toBeNull();
  });

  it('"Mostra altri" loads the next page', async () => {
    const fetchMock = mockApi({
      'GET /api/places': (_, url) =>
        url.searchParams.get('offset') === '1'
          ? json({ items: [summary(VISITED)], total: 2, counts: { toVisit: 1, visited: 1 } })
          : json({ items: [summary(PLACE)], total: 2, counts: { toVisit: 1, visited: 1 } }),
    });
    openAt('/');
    await screen.findByText('Da Michele');
    expect(screen.queryByText('Gelateria Fantasia')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mostra altri' }));
    expect(await screen.findByText('Gelateria Fantasia')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mostra altri' })).not.toBeInTheDocument();
    expect(calls(fetchMock, 'GET', '/api/places')).toHaveLength(2);
  });
});

describe('Add and edit a place', () => {
  it('validates, then creates the place and opens it', async () => {
    const fetchMock = mockApi({
      'POST /api/places': () => json({ ...PLACE, id: 'p9', name: 'Sorbillo' }, 201),
      'GET /api/places/p9': () => json({ ...PLACE, id: 'p9', name: 'Sorbillo' }),
    });
    openAt('/aggiungi');
    const name = await screen.findByRole('textbox', { name: 'Nome' });
    expect(screen.getByLabelText(/Città/)).toHaveValue('Napoli'); // home city from the profile
    await userEvent.click(screen.getByRole('button', { name: 'Salva il luogo' }));
    expect(await screen.findByText('Scrivi il nome del luogo.')).toBeInTheDocument();
    expect(screen.getByText('Scegli una categoria.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/places')).toHaveLength(0);

    await userEvent.type(name, 'Sorbillo');
    await userEvent.click(screen.getByRole('combobox', { name: /Categoria/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Pizzeria/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Salva il luogo' }));

    await waitFor(() => expect(window.location.pathname).toBe('/luoghi/p9'));
    const [, init] = calls(fetchMock, 'POST', '/api/places')[0]!;
    expect(bodyOf(init)).toMatchObject({
      name: 'Sorbillo',
      categoryId: '0193a000-0000-7000-8000-000000000002',
      status: 'to_visit',
      city: 'Napoli',
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Sorbillo' })).toBeInTheDocument();
  });

  it('shows server field errors next to the field', async () => {
    mockApi({
      'POST /api/places': () => apiError(400, 'validation', { mapUrl: 'places.errors.map_url_invalid' }),
    });
    openAt('/aggiungi');
    await userEvent.type(await screen.findByRole('textbox', { name: 'Nome' }), 'X');
    await userEvent.click(screen.getByRole('combobox', { name: /Categoria/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Pizzeria/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Salva il luogo' }));
    expect(await screen.findByText('Inserisci un link web completo.')).toBeInTheDocument();
  });

  it('edits an existing place with PUT', async () => {
    const fetchMock = mockApi({
      'GET /api/places/p1': () => json(PLACE),
      'PUT /api/places/p1': (init) => json({ ...PLACE, ...(bodyOf(init) as object) }),
    });
    openAt('/luoghi/p1/modifica');
    const name = await screen.findByRole('textbox', { name: 'Nome' });
    expect(name).toHaveValue('Da Michele');
    await userEvent.clear(name);
    await userEvent.type(name, "L'antica pizzeria");
    await userEvent.click(screen.getByRole('button', { name: /^Salva$/ }));
    await waitFor(() => expect(window.location.pathname).toBe('/luoghi/p1'));
    const [, init] = calls(fetchMock, 'PUT', '/api/places/p1')[0]!;
    expect(bodyOf(init)).toMatchObject({ name: "L'antica pizzeria" });
  });
});

describe('Place detail', () => {
  it('shows the details, moves to the trash and can undo', async () => {
    const fetchMock = mockApi({
      'GET /api/places/p2': () => json(VISITED),
      'DELETE /api/places/p2': () => noContent(),
      'POST /api/places/p2/restore': () => json(VISITED),
      'GET /api/places': () => list([]),
    });
    openAt('/luoghi/p2');
    expect(await screen.findByRole('heading', { level: 1, name: 'Gelateria Fantasia' })).toBeInTheDocument();
    expect(screen.getByText('Pistacchio top')).toBeInTheDocument();
    expect(screen.getByText(/Visitato il 2 novembre 2026/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Apri in Google Maps/ })).toHaveAttribute(
      'href',
      expect.stringContaining('google.com/maps'),
    );
    // The maps app is a choice of this device.
    act(() => setPreferences({ maps: 'apple' }));
    expect(await screen.findByRole('link', { name: /Apri in Apple Mappe/ })).toHaveAttribute(
      'href',
      expect.stringContaining('https://maps.apple.com/'),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Sposta nel cestino' }));
    expect(await screen.findByText('Gelateria Fantasia spostato nel cestino')).toBeInTheDocument();
    expect(calls(fetchMock, 'DELETE', '/api/places/p2')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/places/p2/restore')).toHaveLength(1));
  });

  it('moving a visited place back to To visit asks first', async () => {
    const fetchMock = mockApi({
      'GET /api/places/p2': () => json(VISITED),
      'DELETE /api/places/p2/visits': () => json({ place: visitedPlace([], VISITED) }),
    });
    openAt('/luoghi/p2');
    await userEvent.click(await screen.findByRole('button', { name: 'Rimetti tra i da visitare' }));
    const confirm = await screen.findByRole('alertdialog');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Rimetti tra i da visitare' }));
    await waitFor(() => expect(calls(fetchMock, 'DELETE', '/api/places/p2/visits')).toHaveLength(1));
  });

  it('an unknown place shows a way back', async () => {
    mockApi({});
    openAt('/luoghi/nope');
    expect(await screen.findByText('Questo luogo non esiste o è stato eliminato.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Torna ai luoghi' })).toHaveAttribute('href', '/');
  });
});

describe('Trash', () => {
  const trashed = { ...summary(VISITED), deletedAt: '2026-12-01T10:00:00.000Z', purgeAt: '2026-12-31T10:00:00.000Z' };

  it('the trash and the places go back to the list they were opened from', async () => {
    mockApi({
      'GET /api/places': () => list([PLACE]),
      'GET /api/places/trash': () => json({ items: [] }),
      [`GET /api/places/${PLACE.id}`]: () => json(PLACE),
    });
    openAt('/da-visitare');
    await userEvent.click(within(await screen.findByRole('main')).getByRole('link', { name: 'Cestino' }));
    const back = () => within(screen.getByRole('main')).getByRole('link', { name: 'Da visitare' });
    await waitFor(() => expect(back()).toHaveAttribute('href', '/da-visitare'));
    await userEvent.click(back());
    await userEvent.click(await screen.findByRole('link', { name: PLACE.name }));
    await waitFor(() => expect(back()).toHaveAttribute('href', '/da-visitare'));

    const [home] = screen.getAllByRole('link', { name: 'Luoghi' });
    await userEvent.click(home!);
    await screen.findByRole('heading', { level: 1, name: 'I tuoi luoghi' });
    await userEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Cestino' }));
    await waitFor(() =>
      expect(within(screen.getByRole('main')).getByRole('link', { name: 'I tuoi luoghi' })).toHaveAttribute(
        'href',
        '/',
      ),
    );
  });

  it('a place in the trash goes back to the trash', async () => {
    mockApi({
      [`GET /api/places/${PLACE.id}`]: () => json({ ...PLACE, deletedAt: '2026-12-01T10:00:00.000Z' }),
    });
    openAt(`/luoghi/${PLACE.id}`);
    await screen.findByRole('heading', { level: 1, name: PLACE.name });
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'Cestino' })).toHaveAttribute('href', '/cestino');
  });

  it('restores a place and empties the trash after confirming', async () => {
    const fetchMock = mockApi({
      'GET /api/places/trash': () => json({ items: [trashed] }),
      'POST /api/places/p2/restore': () => json(VISITED),
      'DELETE /api/places/trash': () => noContent(),
    });
    openAt('/cestino');
    expect(await screen.findByText('Gelateria Fantasia')).toBeInTheDocument();
    expect(screen.getByText(/Eliminazione automatica il 31 dic 2026/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ripristina' }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/places/p2/restore')).toHaveLength(1));
    // On touch screens a swipe to the right does the same.
    swipe(screen.getByText('Gelateria Fantasia'), 150);
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/places/p2/restore')).toHaveLength(2));

    await userEvent.click(screen.getByRole('button', { name: 'Svuota il cestino' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Svuotare il cestino?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Elimina per sempre' }));
    await waitFor(() => expect(calls(fetchMock, 'DELETE', '/api/places/trash')).toHaveLength(1));
  });

  it('deletes one place forever after confirming', async () => {
    const fetchMock = mockApi({
      'GET /api/places/trash': () => json({ items: [trashed] }),
      'DELETE /api/places/p2/permanent': () => noContent(),
    });
    openAt('/cestino');
    await userEvent.click(await screen.findByRole('button', { name: 'Elimina per sempre Gelateria Fantasia' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Eliminare per sempre?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Elimina per sempre' }));
    await waitFor(() => expect(calls(fetchMock, 'DELETE', '/api/places/p2/permanent')).toHaveLength(1));
  });
});

describe('Find the place on OpenStreetMap', () => {
  it('fills name, address, city, position and category from a search result', async () => {
    mockApi({
      'GET /api/geocode': () =>
        json({
          results: [
            {
              label: 'Pizzeria Sorbillo, Via dei Tribunali 32, Napoli',
              name: 'Pizzeria Sorbillo',
              kind: 'amenity:restaurant',
              cuisine: 'pizza',
              lat: 40.85,
              lng: 14.25,
              address: 'Via dei Tribunali 32',
              city: 'Napoli',
            },
          ],
        }),
    });
    openAt('/aggiungi');
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Cerca il locale' }), 'Sorbillo Napoli{Enter}');
    await userEvent.click(await screen.findByRole('button', { name: /Pizzeria Sorbillo/ }));
    expect(screen.getByRole('textbox', { name: 'Nome' })).toHaveValue('Pizzeria Sorbillo');
    expect(screen.getByLabelText('Indirizzo')).toHaveValue('Via dei Tribunali 32');
    expect(screen.getByLabelText('Città')).toHaveValue('Napoli');
    expect(screen.getByRole('combobox', { name: /Categoria/ })).toHaveTextContent('Pizzeria');
    expect(await screen.findByText('Compilato con i dati di Pizzeria Sorbillo')).toBeInTheDocument();
  });

  it('keeps a name typed by the user', async () => {
    mockApi({
      'GET /api/geocode': () =>
        json({
          results: [
            {
              label: 'X',
              name: 'Bar Centrale',
              kind: 'amenity:cafe',
              cuisine: null,
              lat: 1,
              lng: 2,
              address: null,
              city: null,
            },
          ],
        }),
    });
    openAt('/aggiungi');
    await userEvent.type(await screen.findByRole('textbox', { name: 'Nome' }), 'Il mio bar');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Cerca il locale' }), 'bar centrale{Enter}');
    await userEvent.click(await screen.findByRole('button', { name: /Bar Centrale/ }));
    expect(screen.getByRole('textbox', { name: 'Nome' })).toHaveValue('Il mio bar');
  });

  it('starts with the cursor in the search box', async () => {
    mockApi({});
    openAt('/aggiungi');
    expect(await screen.findByRole('searchbox', { name: 'Cerca il locale' })).toHaveFocus();
  });

  it('shows suggestions while typing, from a pause, without moving the cursor', async () => {
    const suggest = vi.fn((_init?: RequestInit, url?: URL) =>
      json({
        results: [
          {
            label: 'Trattoria da Nennella, Napoli',
            name: `Trattoria da Nennella (${url?.searchParams.get('q')})`,
            kind: 'amenity:restaurant',
            cuisine: null,
            lat: 40.84,
            lng: 14.25,
            address: null,
            city: 'Napoli',
          },
        ],
      }),
    );
    const fetchMock = mockApi({
      'GET /api/map/config': () =>
        json({
          tileUrl: 'https://tile.example/{z}/{x}/{y}.png',
          attribution: 'OSM',
          geocodingEnabled: true,
          suggestEnabled: true,
        }),
      'GET /api/geocode/suggest': suggest,
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    openAt('/aggiungi');
    const box = await screen.findByRole('searchbox', { name: 'Cerca il locale' });
    await user.type(box, 'ne');
    // Longer than the pause before a suggestion is asked.
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(suggest).not.toHaveBeenCalled(); // fewer than 3 characters
    await user.type(box, 'nnella');
    // one call for the whole burst of typing, with the last text
    await user.click(await screen.findByRole('button', { name: /Trattoria da Nennella \(nennella\)/ }));
    expect(suggest).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('textbox', { name: 'Nome' })).toHaveValue('Trattoria da Nennella (nennella)');
    // the full search (Nominatim) is still the button's
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith('/api/geocode?'))).toBe(false);
  });

  it.each([
    ['with Nominatim', true, 'Pizzeria'],
    // Photon alone says only "restaurant": no Pizzeria, and the test categories have no Ristorante to guess
    ['falling back to Photon when Nominatim fails', false, 'Scegli una categoria'],
  ])('picks the category of a suggestion %s', async (_label, nominatimUp, category) => {
    const photon = {
      label: 'Gino Sorbillo, Via dei Tribunali 32, Napoli',
      name: 'Gino Sorbillo',
      kind: 'amenity:restaurant',
      cuisine: null,
      lat: 40.85,
      lng: 14.25,
      address: 'Via dei Tribunali 32',
      city: 'Napoli',
      osm: 'N42',
    };
    const details = vi.fn((_init?: RequestInit, url?: URL) => {
      expect(url?.searchParams.get('osm')).toBe('N42');
      return nominatimUp
        ? json({ result: { ...photon, label: 'Nominatim label', cuisine: 'pizza', osm: undefined } })
        : apiError(503, 'geocoder_unavailable');
    });
    mockApi({
      'GET /api/map/config': () =>
        json({
          tileUrl: 'https://tile.example/{z}/{x}/{y}.png',
          attribution: 'OSM',
          geocodingEnabled: true,
          suggestEnabled: true,
        }),
      'GET /api/geocode/suggest': () => json({ results: [photon] }),
      'GET /api/geocode/details': details,
    });
    openAt('/aggiungi');
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Cerca il locale' }), 'sorbillo');
    await userEvent.click(await screen.findByRole('button', { name: /Gino Sorbillo/ }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Nome' })).toHaveValue('Gino Sorbillo'));
    expect(details).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('combobox', { name: /Categoria/ })).toHaveTextContent(category);
    expect(screen.getByLabelText('Indirizzo')).toHaveValue('Via dei Tribunali 32');
  });

  describe('suggestions', () => {
    const photon = {
      label: 'Gino Sorbillo, Via dei Tribunali 32, Napoli',
      name: 'Gino Sorbillo',
      kind: 'amenity:restaurant',
      cuisine: null,
      lat: 40.85,
      lng: 14.25,
      address: null,
      city: null,
      osm: 'N42',
    };
    const mapConfig = () =>
      json({
        tileUrl: 'https://tile.example/{z}/{x}/{y}.png',
        attribution: 'OSM',
        geocodingEnabled: true,
        suggestEnabled: true,
      });

    it('asks Nominatim once more after its one-second limit, and fills the gaps of Photon', async () => {
      let calls = 0;
      const details = vi.fn(() =>
        ++calls === 1
          ? json({ error: { code: 'rate_limited', message: 'x', requestId: 'r', retryAfter: 0.01 } }, 429)
          : json({
              result: {
                ...photon,
                cuisine: 'pizza',
                address: 'Via dei Tribunali 32',
                city: 'Napoli',
                osm: undefined,
              },
            }),
      );
      mockApi({
        'GET /api/map/config': mapConfig,
        'GET /api/geocode/suggest': () => json({ results: [photon] }),
        'GET /api/geocode/details': details,
      });
      openAt('/aggiungi');
      await userEvent.type(await screen.findByRole('searchbox', { name: 'Cerca il locale' }), 'sorbillo');
      await userEvent.click(await screen.findByRole('button', { name: /Gino Sorbillo/ }));
      await waitFor(() => expect(screen.getByLabelText('Indirizzo')).toHaveValue('Via dei Tribunali 32'));
      expect(details).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('combobox', { name: /Categoria/ })).toHaveTextContent('Pizzeria');
    });

    it('credits Overture only when an Overture result is shown', async () => {
      let overture = false;
      mockApi({
        'GET /api/map/config': mapConfig,
        'GET /api/geocode/suggest': () =>
          json({
            results: overture
              ? [
                  photon,
                  {
                    ...photon,
                    name: 'Da Mario',
                    label: 'Da Mario, Napoli',
                    lat: 40.9,
                    osm: undefined,
                    source: 'overture',
                  },
                ]
              : [photon],
          }),
      });
      openAt('/aggiungi');
      const box = await screen.findByRole('searchbox', { name: 'Cerca il locale' });
      await userEvent.type(box, 'sorbillo');
      expect(await screen.findByText(/Photon/)).toBeInTheDocument();
      expect(screen.queryByText(/Overture/)).not.toBeInTheDocument();
      overture = true;
      await userEvent.type(box, 'x');
      expect(await screen.findByText(/Overture Maps/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Da Mario/ })).toBeInTheDocument();
    });

    it('keeps the suggestion as it is when Nominatim does not know the place', async () => {
      mockApi({
        'GET /api/map/config': mapConfig,
        'GET /api/geocode/suggest': () => json({ results: [photon] }),
        'GET /api/geocode/details': () => json({ result: null }),
      });
      openAt('/aggiungi');
      await userEvent.type(await screen.findByRole('searchbox', { name: 'Cerca il locale' }), 'sorbillo');
      await userEvent.click(await screen.findByRole('button', { name: /Gino Sorbillo/ }));
      await waitFor(() => expect(screen.getByRole('textbox', { name: 'Nome' })).toHaveValue('Gino Sorbillo'));
      expect(screen.getByRole('combobox', { name: /Categoria/ })).toHaveTextContent('Scegli una categoria');
    });

    it('hides the suggestions with Esc or when the text gets too short, and ignores their errors', async () => {
      let fail = false;
      const suggest = vi.fn(() => (fail ? apiError(429, 'rate_limited') : json({ results: [photon] })));
      mockApi({ 'GET /api/map/config': mapConfig, 'GET /api/geocode/suggest': suggest });
      openAt('/aggiungi');
      const box = await screen.findByRole('searchbox', { name: 'Cerca il locale' });
      await userEvent.type(box, 'sorbillo');
      expect(await screen.findByRole('button', { name: /Gino Sorbillo/ })).toBeInTheDocument();
      expect(screen.getByText(/Photon/)).toBeInTheDocument();
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('button', { name: /Gino Sorbillo/ })).not.toBeInTheDocument();

      await userEvent.type(box, 'x');
      expect(await screen.findByRole('button', { name: /Gino Sorbillo/ })).toBeInTheDocument();
      await userEvent.clear(box);
      await userEvent.type(box, 'so');
      expect(screen.queryByRole('button', { name: /Gino Sorbillo/ })).not.toBeInTheDocument();

      fail = true;
      await userEvent.type(box, 'rbi');
      await waitFor(() => expect(suggest).toHaveBeenCalledTimes(3));
      expect(screen.queryByRole('button', { name: /Gino Sorbillo/ })).not.toBeInTheDocument();
      expect(document.querySelector('[data-sonner-toast]')).toBeNull(); // no error toast for a suggestion
    });
  });
});

describe('Ticking off from a list', () => {
  const visit = { ...VISIT, rating: 5 };
  const photo = { id: 'ph1', width: 8, height: 6, url: '/api/photos/ph1', thumbUrl: '/api/photos/ph1?size=thumb' };

  it('"Da visitare": the dialog stays until the photos are up, though the place has left the list', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    let visited = false;
    let finishUpload = () => {};
    const fetchMock = mockApi({
      'GET /api/places': () => (visited ? list([], { toVisit: 0, visited: 1 }) : list([PLACE])),
      'POST /api/places/p1/visits': () => {
        visited = true;
        return json({ place: visitedPlace([visit]), visit }, 201);
      },
      'POST /api/visits/v1/photos': () =>
        new Promise<Response>((ok) => {
          finishUpload = () => ok(json(photo, 201));
        }),
    });
    openAt('/da-visitare');
    await userEvent.click(await screen.findByRole('button', { name: 'Segna Da Michele come visitato' }));
    const dialog = await screen.findByRole('dialog', { name: "Com'è andata?" });
    within(dialog).getByRole('slider').focus();
    await userEvent.keyboard('{End}');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Aggiungi dettagli' }));
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    await userEvent.upload(dialog.querySelector<HTMLInputElement>('input[type="file"]')!, file);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Spunta!' }));

    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/visits/v1/photos')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: 'Segna Da Michele come visitato' })).not.toBeInTheDocument();
    // Still there, saying it is saving, and nothing closes it until the upload ends.
    expect(within(dialog).getByRole('button', { name: 'Salvataggio…' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Annulla' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Chiudi' }));
    expect(screen.getByRole('dialog')).toBe(dialog);

    act(() => finishUpload());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(document.getElementById('main')).toHaveFocus());
  });

  it('closing without saving gives the focus back to the button', async () => {
    mockApi({ 'GET /api/places': () => list([PLACE]) });
    openAt('/da-visitare');
    const button = await screen.findByRole('button', { name: 'Segna Da Michele come visitato' });
    await userEvent.click(button);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(button).toHaveFocus());
  });
});
