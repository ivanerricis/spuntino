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
  act(() => void toast.dismiss());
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

describe('Place form: shared by another app', () => {
  it('fills in what was shared, cleans the address and asks before losing it', async () => {
    const fetchMock = mockApi({
      'POST /api/places': () => json(CREATED, 201),
      'GET /api/places/p9': () => json(CREATED),
    });
    const text = 'Sorbillo\nVia Tribunali 32, 80138 Napoli\nhttps://maps.example/abc';
    openAt(`/aggiungi?${new URLSearchParams({ text })}`);
    expect(await screen.findByRole('textbox', { name: 'Nome' })).toHaveValue('Sorbillo');
    await waitFor(() => expect(window.location.search).toBe(''));
    expect(screen.getByRole('textbox', { name: 'Nome' })).toHaveValue('Sorbillo');
    await userEvent.click(screen.getAllByRole('link', { name: 'Traguardi' })[0]!);
    const ask = await screen.findByRole('alertdialog');
    await userEvent.click(within(ask).getAllByRole('button')[0]!);
    expect(window.location.pathname).toBe('/aggiungi');
    await userEvent.click(screen.getByRole('combobox', { name: /Categoria/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Pizzeria/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Salva il luogo' }));
    await waitFor(() => expect(window.location.pathname).toBe('/luoghi/p9'));
    expect(bodyOf(calls(fetchMock, 'POST', '/api/places')[0]![1])).toMatchObject({
      name: 'Sorbillo',
      address: 'Via Tribunali 32, 80138 Napoli',
      city: '',
      mapUrl: 'https://maps.example/abc',
      coords: null,
    });
  }, 30_000);
});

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
    expect(await screen.findByText('Dai un voto da 0,5 a 5 stelle.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/places')).toHaveLength(0);

    screen.getByRole('slider').focus();
    await userEvent.keyboard('{End}{ArrowLeft}{ArrowLeft}');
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
      firstVisit: { rating: 4, visitedOn: (date as HTMLInputElement).value, review: 'Ottima', spent: null },
    });
  }, 30_000);

  it('the date and the currency of the first visit can be chosen', async () => {
    mockApi({});
    openAt('/aggiungi');
    await userEvent.click(await screen.findByRole('radio', { name: 'Visitato' }));
    const date = screen.getByLabelText('Data della visita');
    // Phones show nothing in an empty date field: the words are shown there, until a day is chosen.
    expect(screen.getByText('Scegli una data')).toBeInTheDocument();
    fireEvent.change(date, { target: { value: '2026-01-02' } });
    expect(date).toHaveValue('2026-01-02');
    expect(screen.queryByText('Scegli una data')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox', { name: 'Valuta' }));
    await userEvent.click(await screen.findByRole('option', { name: /USD/ }));
    expect(screen.getByRole('combobox', { name: 'Valuta' })).toHaveTextContent('USD');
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
          : apiError(409, 'storage_limit'),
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
    expect(screen.getByText('Hai finito lo spazio per foto e scontrini.')).toBeInTheDocument();
  });
});

describe('Place form: visited places and visits', () => {
  it('creating a visited place sends the first visit with the amount, and its photos go to that visit', async () => {
    const visit = {
      id: 'v9',
      placeId: 'p9',
      visitedOn: null,
      rating: 4.5,
      review: null,
      spent: 12.5,
      currency: 'EUR',
      photos: [],
      receipt: null,
      createdAt: CREATED.createdAt,
      updatedAt: CREATED.updatedAt,
    };
    const created = { ...CREATED, status: 'visited' as const, rating: 4.5, visitCount: 1, visits: [visit] };
    const fetchMock = mockApi({
      'POST /api/places': () => json(created, 201),
      'GET /api/places/p9': () => json(created),
      'POST /api/visits/v9/photos': () =>
        json({ id: 'ph1', width: 8, height: 6, url: '/api/photos/ph1', thumbUrl: '/api/photos/ph1?size=thumb' }, 201),
    });
    const user = userEvent.setup({ applyAccept: false });
    openAt('/aggiungi');
    await fillRequired();
    await user.click(screen.getByRole('radio', { name: 'Visitato' }));
    screen.getByRole('slider').focus();
    await user.keyboard('{End}{ArrowLeft}');
    // Pasted, not typed: every keystroke re-renders the whole form, too slow under coverage.
    await user.click(screen.getByLabelText('Importo speso'));
    await user.paste('12,50');
    expect(screen.getByRole('combobox', { name: 'Valuta' })).toHaveTextContent('EUR');
    await user.click(screen.getByLabelText('Note'));
    await user.paste('Tornare per il tiramisù');
    await user.upload(screen.getByLabelText('Aggiungi foto'), image('a.jpg'));
    await user.click(screen.getByRole('button', { name: 'Salva il luogo' }));

    await waitFor(() => expect(window.location.pathname).toBe('/luoghi/p9'));
    expect(bodyOf(calls(fetchMock, 'POST', '/api/places')[0]![1])).toMatchObject({
      status: 'visited',
      notes: 'Tornare per il tiramisù',
      firstVisit: { rating: 4.5, spent: 12.5, currency: 'EUR' },
    });
    expect(calls(fetchMock, 'POST', '/api/visits/v9/photos')).toHaveLength(1);
    expect(calls(fetchMock, 'POST', '/api/places/p9/photos')).toHaveLength(0);
  }, 30_000);

  it('a wrong amount is reported at the field and nothing is sent', async () => {
    const fetchMock = mockApi({});
    openAt('/aggiungi');
    await fillRequired();
    await userEvent.click(screen.getByRole('radio', { name: 'Visitato' }));
    screen.getByRole('slider').focus();
    await userEvent.keyboard('{End}');
    await userEvent.type(screen.getByLabelText('Importo speso'), 'tanto');
    await userEvent.click(screen.getByRole('button', { name: 'Salva il luogo' }));
    expect(await screen.findByText('Scrivi un importo valido, ad esempio 12,50.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/places')).toHaveLength(0);
  }, 40_000);

  it('editing a place has the notes but no visit fields: visits are managed from its page', async () => {
    const visited = { ...PLACE, status: 'visited' as const, rating: 4, visitCount: 1, notes: 'Una nota' };
    mockApi({ 'GET /api/places/p1': () => json(visited) });
    openAt('/luoghi/p1/modifica');
    expect(await screen.findByLabelText('Note')).toHaveValue('Una nota');
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Recensione')).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Visitato' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Apri la scheda' })).toHaveAttribute('href', '/luoghi/p1');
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

describe('Place form: address and map link', () => {
  it('sends what was typed, once a wrong link has been put right', async () => {
    const fetchMock = mockApi({
      'POST /api/places': () => json(CREATED, 201),
      'GET /api/places/p9': () => json(CREATED),
    });
    openAt('/aggiungi');
    await fillRequired();
    const link = screen.getByRole('textbox', { name: 'Link alla mappa' });
    const city = screen.getByRole('textbox', { name: 'Città' });
    await userEvent.type(screen.getByRole('textbox', { name: 'Indirizzo' }), 'Via Tribunali 32');
    await userEvent.clear(city);
    await userEvent.type(city, 'Napoli');
    await userEvent.type(link, 'non un link');
    await userEvent.click(screen.getByRole('button', { name: 'Salva il luogo' }));
    expect(link).toBeInvalid();
    expect(link).toHaveFocus();
    expect(calls(fetchMock, 'POST', '/api/places')).toHaveLength(0);

    await userEvent.clear(link);
    await userEvent.type(link, 'https://maps.example/abc');
    expect(link).toBeValid();
    await userEvent.click(screen.getByRole('button', { name: 'Salva il luogo' }));
    await waitFor(() => expect(window.location.pathname).toBe('/luoghi/p9'));
    expect(bodyOf(calls(fetchMock, 'POST', '/api/places')[0]![1])).toMatchObject({
      address: 'Via Tribunali 32',
      city: 'Napoli',
      mapUrl: 'https://maps.example/abc',
    });
  }, 30_000);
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
