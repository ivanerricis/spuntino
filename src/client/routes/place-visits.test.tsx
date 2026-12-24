import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import type { PlaceDto } from '@shared/places';
import type { VisitDto } from '@shared/visits';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n, { initI18n } from '../i18n';
import { resetPreferences } from '../lib/preferences';
import { PLACE, VISIT, bodyOf, calls, json, mockApi, openAt, summary, visitedPlace } from '../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  act(() => void toast.dismiss());
  vi.unstubAllGlobals();
  resetPreferences();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

const photo = (id: string) => ({
  id,
  width: 800,
  height: 600,
  url: `/api/photos/${id}`,
  thumbUrl: `/api/photos/${id}?size=thumb`,
});
const NEW: VisitDto = {
  ...VISIT,
  id: 'v2',
  visitedOn: '2026-12-10',
  rating: 3.5,
  review: 'Più buono la seconda volta',
  spent: 27,
  currency: 'EUR',
  photos: [photo('vp2')],
  receipt: { width: 8, height: 6, url: '/api/visits/v2/receipt', thumbUrl: '/api/visits/v2/receipt?size=thumb' },
};
const OLD: VisitDto = { ...VISIT, id: 'v1', visitedOn: '2026-11-02', rating: 4.5, spent: 20, currency: 'EUR' };
const TWICE: PlaceDto = {
  ...visitedPlace([NEW, OLD]),
  notes: 'Prendere la margherita',
  photos: [photo('own1')],
  spending: [{ currency: 'EUR', average: 23.5, count: 2 }],
};

describe('Place detail with several visits', () => {
  it('shows the average, the number of visits, the average spend, the notes and one card per visit', async () => {
    mockApi({ 'GET /api/places/p1': () => json(TWICE) });
    openAt('/luoghi/p1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Da Michele' })).toBeInTheDocument();
    // (3.5 + 4.5) / 2 = 4
    expect(screen.getAllByRole('meter', { name: 'Voto' })[0]).toHaveAttribute('aria-valuetext', '4 stelle');
    expect(screen.getByText('2 visite')).toBeInTheDocument();
    expect(screen.getByText(/Spesa media: 23,50\s€/)).toBeInTheDocument();
    expect(screen.getByText(/Ultima visita il 10 dicembre 2026/)).toBeInTheDocument();
    expect(screen.getByText('Prendere la margherita')).toBeInTheDocument();

    const visits = within(screen.getByRole('region', { name: 'Le tue visite' }));
    const cards = visits.getAllByRole('listitem').filter((li) => li.querySelector('h3'));
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByRole('heading', { name: '10 dicembre 2026' })).toBeInTheDocument();
    expect(within(cards[0]!).getByText('Più buono la seconda volta')).toBeInTheDocument();
    expect(within(cards[0]!).getByText(/Speso: 27,00\s€/)).toBeInTheDocument();
    expect(within(cards[0]!).getByRole('meter')).toHaveAttribute('aria-valuetext', '3,5 stelle');
    expect(within(cards[1]!).getByRole('heading', { name: '2 novembre 2026' })).toBeInTheDocument();
  });

  it('the carousel holds the visits photos newest first, then the place photos; the receipt opens full screen', async () => {
    mockApi({ 'GET /api/places/p1': () => json(TWICE) });
    openAt('/luoghi/p1');
    await screen.findByRole('heading', { level: 1, name: 'Da Michele' });
    const slides = screen.getAllByRole('img', { name: /^Foto \d di Da Michele$/ });
    expect(slides.map((s) => s.getAttribute('src'))).toEqual(['/api/photos/vp2', '/api/photos/own1']);

    await userEvent.click(screen.getByRole('button', { name: 'Apri lo scontrino a schermo intero' }));
    const dialog = await screen.findByRole('dialog', { name: 'Scontrino di Da Michele' });
    expect(within(dialog).getByRole('img', { name: 'Foto dello scontrino' })).toHaveAttribute(
      'src',
      '/api/visits/v2/receipt?v=2026-12-10T10%3A00%3A00.000Z',
    );
  });

  it('adds a visit from the detail', async () => {
    const added: VisitDto = { ...VISIT, id: 'v3', rating: 5 };
    const fetchMock = mockApi({
      'GET /api/places/p1': () => json(visitedPlace([OLD])),
      'POST /api/places/p1/visits': () => json({ place: visitedPlace([added, OLD]), visit: added }, 201),
    });
    openAt('/luoghi/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Aggiungi visita' }));
    const dialog = await screen.findByRole('dialog', { name: "Com'è andata?" });
    dialog.querySelector<HTMLElement>('[role="slider"]')!.focus();
    await userEvent.keyboard('{End}');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salva la visita' }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/places/p1/visits')).toHaveLength(1));
    expect(bodyOf(calls(fetchMock, 'POST', '/api/places/p1/visits')[0]![1])).toMatchObject({ rating: 5 });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('edits a visit in the dialog, with its details already open', async () => {
    const fetchMock = mockApi({
      'GET /api/places/p1': () => json(TWICE),
      'PUT /api/visits/v2': () => json({ place: TWICE, visit: NEW }),
    });
    openAt('/luoghi/p1');
    await userEvent.click(await screen.findByRole('button', { name: /^Modifica la visita 10 dicembre 2026$/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Modifica la visita' });
    expect(within(dialog).getByLabelText('Recensione')).toHaveValue('Più buono la seconda volta');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salva' }));
    await waitFor(() => expect(calls(fetchMock, 'PUT', '/api/visits/v2')).toHaveLength(1));
    expect(bodyOf(calls(fetchMock, 'PUT', '/api/visits/v2')[0]![1])).toMatchObject({ rating: 3.5, spent: 27 });
  });

  it('deletes one visit after confirming', async () => {
    const fetchMock = mockApi({
      'GET /api/places/p1': () => json(TWICE),
      'DELETE /api/visits/v1': () => json(visitedPlace([NEW])),
    });
    openAt('/luoghi/p1');
    await userEvent.click(await screen.findByRole('button', { name: /^Elimina la visita 2 novembre 2026$/ }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Eliminare la visita?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Elimina la visita' }));
    await waitFor(() => expect(calls(fetchMock, 'DELETE', '/api/visits/v1')).toHaveLength(1));
    expect(await screen.findByText('Visita eliminata')).toBeInTheDocument();
  });

  it('going back to "to visit" says how many visits will be deleted', async () => {
    mockApi({ 'GET /api/places/p1': () => json(TWICE) });
    openAt('/luoghi/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Rimetti tra i da visitare' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText(/Tutte le 2 visite/)).toBeInTheDocument();
  });

  it('a place that was never visited has no visits section and offers "Segna come visitato"', async () => {
    mockApi({ 'GET /api/places/p1': () => json(PLACE) });
    openAt('/luoghi/p1');
    expect(await screen.findByRole('button', { name: 'Segna come visitato' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Le tue visite' })).not.toBeInTheDocument();
    expect(screen.queryByText(/visite$/)).not.toBeInTheDocument();
  });
});

describe('Places list with visits', () => {
  const top = visitedPlace([NEW, OLD], { ...PLACE, id: 'p5', name: 'Trattoria Da Gigi' });
  const once = visitedPlace([OLD], { ...PLACE, id: 'p6', name: 'Sushi Ichi' });
  const list = (items: PlaceDto[]) =>
    json({ items: items.map(summary), total: items.length, counts: { toVisit: 0, visited: items.length } });

  it('shows "I tuoi top 3" first, with a visits badge only on places visited more than once', async () => {
    mockApi({
      'GET /api/places': () => list([top, once]),
      'GET /api/places/top': () => json({ items: [summary(top)] }),
    });
    openAt('/');
    const topSection = await screen.findByRole('region', { name: 'I tuoi top 3' });
    expect(within(topSection).getByRole('link', { name: 'Trattoria Da Gigi' })).toHaveAttribute('href', '/luoghi/p5');
    expect(within(topSection).getByText('2 visite')).toBeInTheDocument();

    const row = (await screen.findAllByText('Trattoria Da Gigi')).map((el) => el.closest('li')!).at(-1)!;
    expect(within(row).getByText('2 visite', { selector: '.sr-only' })).toBeInTheDocument();
    const sushi = screen.getByText('Sushi Ichi').closest('li')!;
    expect(within(sushi).queryByText(/visit/)).not.toBeInTheDocument();
  });

  it('the top row hides while searching or filtering, and when nobody was visited twice', async () => {
    mockApi({ 'GET /api/places': () => list([once]), 'GET /api/places/top': () => json({ items: [] }) });
    openAt('/');
    await screen.findByText('Sushi Ichi');
    expect(screen.queryByRole('region', { name: 'I tuoi top 3' })).not.toBeInTheDocument();
  });

  it('does not show the top row when a filter is on', async () => {
    mockApi({
      'GET /api/places': () => list([top]),
      'GET /api/places/top': () => json({ items: [summary(top)] }),
    });
    openAt('/?stato=visited');
    await screen.findAllByText('Trattoria Da Gigi');
    expect(screen.queryByRole('region', { name: 'I tuoi top 3' })).not.toBeInTheDocument();
  });

  it('filters by a minimum rating in half stars and offers "Più visitati"', async () => {
    const fetchMock = mockApi({ 'GET /api/places': () => list([top]) });
    openAt('/');
    await screen.findAllByText('Trattoria Da Gigi');
    await userEvent.click(screen.getByRole('button', { name: 'Filtri' }));
    const sheet = await screen.findByRole('dialog', { name: 'Filtra e ordina' });
    await userEvent.click(within(sheet).getByRole('combobox', { name: 'Voto minimo' }));
    await userEvent.click(await screen.findByRole('option', { name: '3,5+ stelle' }));
    await userEvent.click(within(sheet).getByRole('combobox', { name: 'Ordina per' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Più visitati' }));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Mostra i risultati' }));

    const params = new URLSearchParams(window.location.search);
    expect(params.get('voto')).toBe('3.5');
    expect(params.get('ordine')).toBe('visits');
    expect(screen.getByText('Almeno 3,5 stelle')).toBeInTheDocument();
    const last = new URL(String(calls(fetchMock, 'GET', '/api/places').at(-1)![0]), 'http://localhost');
    expect(last.searchParams.get('minRating')).toBe('3.5');
    expect(last.searchParams.get('sort')).toBe('visits');
  });
});

describe('Focus after the visit dialog', () => {
  it('goes back to the button that opened it', async () => {
    mockApi({ 'GET /api/places/p1': () => json(TWICE) });
    openAt('/luoghi/p1');
    const button = await screen.findByRole('button', { name: 'Aggiungi visita' });
    await userEvent.click(button);
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(button).toHaveFocus());

    const edit = screen.getAllByRole('button', { name: /^Modifica / })[0]!;
    await userEvent.click(edit);
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(edit).toHaveFocus());
  });

  it('after the first visit is saved, it is on the button that took its place', async () => {
    let place = PLACE;
    mockApi({
      'GET /api/places/p1': () => json(place),
      'POST /api/places/p1/visits': () => {
        place = visitedPlace([NEW]);
        return json({ place, visit: NEW }, 201);
      },
    });
    openAt('/luoghi/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Segna come visitato' }));
    const dialog = await screen.findByRole('dialog');
    within(dialog).getByRole('slider').focus();
    await userEvent.keyboard('{End}');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Spunta!' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(document.body).not.toHaveFocus());
    expect([screen.getByRole('button', { name: 'Aggiungi visita' }), document.getElementById('main')]).toContain(
      document.activeElement,
    );
  });
});
