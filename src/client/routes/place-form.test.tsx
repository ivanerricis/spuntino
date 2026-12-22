import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { initI18n } from '../i18n';
import { PLACE, apiError, bodyOf, calls, json, mockApi, openAt, summary } from '../test/harness';

beforeAll(() => {
  initI18n('it');
});
beforeEach(() => {
  // jsdom has no object URLs: the queued photo previews need one each.
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:photo-${++n}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  act(() => toast.dismiss());
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'geolocation');
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

const CREATED = { ...PLACE, id: 'p9', name: 'Sorbillo' };
const image = (name: string, type = 'image/jpeg') => new File(['x'], name, { type });

/** Fills the two required fields of a new place. */
async function fillRequired(name = 'Sorbillo') {
  await userEvent.type(await screen.findByRole('textbox', { name: 'Nome' }), name);
  await userEvent.click(screen.getByRole('combobox', { name: /Categoria/ }));
  await userEvent.click(await screen.findByRole('option', { name: /Pizzeria/ }));
}

describe('Place form: visit', () => {
  it('a visited place needs a rating; "Oggi" fills the date and the review counter follows', async () => {
    const fetchMock = mockApi({
      'POST /api/places': () => json(CREATED, 201),
      'GET /api/places/p9': () => json(CREATED),
    });
    openAt('/aggiungi');
    await fillRequired();
    expect(screen.getByLabelText('Note')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Visitato' }));
    expect(screen.getByLabelText('Recensione')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Salva il luogo' }));
    expect(await screen.findByText('Dai un voto da 1 a 5 stelle.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/places')).toHaveLength(0);

    fireEvent.change(screen.getByRole('slider'), { target: { value: '4' } });
    await userEvent.click(screen.getByRole('button', { name: 'Oggi' }));
    const date = screen.getByLabelText('Data della visita');
    expect(date).not.toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Oggi' })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Recensione'), 'Ottima');
    expect(screen.getByText('6 di 5000 caratteri')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Salva il luogo' }));
    await waitFor(() => expect(window.location.pathname).toBe('/luoghi/p9'));
    expect(bodyOf(calls(fetchMock, 'POST', '/api/places')[0]![1])).toMatchObject({
      status: 'visited',
      rating: 4,
      visitedOn: (date as HTMLInputElement).value,
      review: 'Ottima',
    });
  });

  it('a server error that is not about a field shows under the form', async () => {
    mockApi({ 'POST /api/places': () => apiError(404, 'not_found') });
    openAt('/aggiungi');
    await fillRequired();
    await userEvent.click(screen.getByRole('button', { name: 'Salva il luogo' }));
    expect(await screen.findByText('Non trovato: forse è stato eliminato.')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/aggiungi');
  });

  it('editing a place that does not exist shows a way back', async () => {
    mockApi({});
    openAt('/luoghi/nope/modifica');
    expect(await screen.findByText('Questo luogo non esiste o è stato eliminato.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Torna ai luoghi' })).toHaveAttribute('href', '/');
  });
});

describe('Place form: photos of a new place', () => {
  it('queues photos (refusing bad ones), lets you remove one, uploads them after saving', async () => {
    let uploads = 0;
    const fetchMock = mockApi({
      'POST /api/places': () => json(CREATED, 201),
      'GET /api/places/p9': () => json(CREATED),
      'POST /api/places/p9/photos': () =>
        ++uploads === 1
          ? json({ id: 'ph1', width: 800, height: 600, url: '/api/photos/ph1', thumbUrl: '/api/photos/ph1?size=thumb' })
          : apiError(500, 'internal'),
    });
    const user = userEvent.setup({ applyAccept: false });
    openAt('/aggiungi');
    await fillRequired();
    const input = screen.getByLabelText('Aggiungi foto');

    await user.upload(input, [image('a.jpg'), image('b.png', 'image/png'), image('c.gif', 'image/gif')]);
    expect(await screen.findByText('Formato non supportato: usa una foto JPEG, PNG o WebP.')).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: /^Foto \d+$/ })).toHaveLength(2);

    await user.upload(
      input,
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => image(`more-${n}.jpg`)),
    );
    expect(await screen.findByText('Puoi aggiungere al massimo 10 foto per luogo.')).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: /^Foto \d+$/ })).toHaveLength(10);
    expect(screen.queryByLabelText('Aggiungi foto')).not.toBeInTheDocument();

    for (const n of [10, 9, 8, 7, 6, 5, 4, 3])
      await user.click(screen.getByRole('button', { name: `Elimina la foto ${n}` }));
    expect(screen.getAllByRole('img', { name: /^Foto \d+$/ })).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Salva il luogo' }));
    await waitFor(() => expect(window.location.pathname).toBe('/luoghi/p9'));
    expect(calls(fetchMock, 'POST', '/api/places/p9/photos')).toHaveLength(2);
    expect(await screen.findByText('1 foto non è stata caricata.')).toBeInTheDocument();
  });
});

describe('Place form: position', () => {
  const RESULT = {
    label: 'Via dei Tribunali 32, Napoli',
    name: null,
    kind: 'place:house',
    cuisine: null,
    lat: 40.851,
    lng: 14.256,
    address: 'Via dei Tribunali 32',
    city: 'Napoli',
  };

  it('"Trova coordinate" asks for an address first, then lists the results and uses the one picked', async () => {
    const fetchMock = mockApi({ 'GET /api/geocode': () => json({ results: [RESULT] }) });
    openAt('/aggiungi');
    const city = await screen.findByLabelText('Città');
    await userEvent.clear(city);
    await userEvent.click(screen.getByRole('button', { name: 'Trova coordinate' }));
    expect(await screen.findByText("Scrivi prima l'indirizzo o la città.")).toBeInTheDocument();
    expect(calls(fetchMock, 'GET', '/api/geocode')).toHaveLength(0);

    await userEvent.type(city, 'Napoli');
    await userEvent.click(screen.getByRole('button', { name: 'Trova coordinate' }));
    expect(await screen.findByText('1 risultato: scegli quello giusto')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Via dei Tribunali 32, Napoli' }));
    expect(screen.getByLabelText('Indirizzo')).toHaveValue('Via dei Tribunali 32');
    expect(await screen.findByText('Posizione impostata')).toBeInTheDocument();
    expect(screen.queryByText('1 risultato: scegli quello giusto')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Togli la posizione' }));
    expect(screen.queryByRole('button', { name: 'Togli la posizione' })).not.toBeInTheDocument();
  });

  it('says when nothing is found, and when the search fails', async () => {
    let fail = false;
    mockApi({
      'GET /api/geocode': () => (fail ? apiError(503, 'geocoder_unavailable') : json({ results: [] })),
    });
    openAt('/aggiungi');
    await userEvent.click(await screen.findByRole('button', { name: 'Trova coordinate' }));
    expect(
      await screen.findByText("Nessun risultato: prova a scrivere l'indirizzo in un altro modo."),
    ).toBeInTheDocument();
    fail = true;
    await userEvent.click(screen.getByRole('button', { name: 'Trova coordinate' }));
    expect(await screen.findByText('La ricerca delle coordinate non risponde: riprova tra poco.')).toBeInTheDocument();
  });

  it('"Usa la mia posizione" uses the device position, and explains when it cannot', async () => {
    mockApi({});
    openAt('/aggiungi');
    const button = await screen.findByRole('button', { name: 'Usa la mia posizione' });
    await userEvent.click(button);
    expect(await screen.findByText('Questo dispositivo non può indicare la posizione.')).toBeInTheDocument();

    let allow = false;
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback, ko: PositionErrorCallback) =>
          allow
            ? ok({ coords: { latitude: 40.8512345, longitude: 14.2567891 } } as GeolocationPosition)
            : ko({ code: 1 } as GeolocationPositionError),
      },
    });
    await userEvent.click(button);
    expect(await screen.findByText('Non ho il permesso di usare la tua posizione.')).toBeInTheDocument();
    allow = true;
    await userEvent.click(button);
    expect(await screen.findByText('Posizione impostata')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Togli la posizione' })).toBeInTheDocument();
  });
});

describe('Place form: similar places', () => {
  it('warns about a place with a similar name, linking the first and counting the others', async () => {
    const other = { ...summary(PLACE), id: 'p7', name: 'Da Michele 2' };
    const fetchMock = mockApi({
      'GET /api/places/similar': () => json({ items: [summary(PLACE), other] }),
    });
    openAt('/aggiungi');
    await userEvent.type(await screen.findByRole('textbox', { name: 'Nome' }), 'Da Mich');
    const note = await screen.findByText(/Hai già:/, {}, { timeout: 2000 });
    const link = within(note.closest('p')!).getByRole('link', { name: 'Da Michele · Napoli' });
    expect(link).toHaveAttribute('href', '/luoghi/p1');
    expect(note.closest('p')).toHaveTextContent('e 1 altro');
    const url = new URL(String(calls(fetchMock, 'GET', '/api/places/similar').at(-1)![0]), 'http://localhost');
    expect(url.searchParams.get('name') ?? url.searchParams.get('q')).toBe('Da Mich');
  });
});
