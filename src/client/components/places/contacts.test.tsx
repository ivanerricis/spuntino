import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { GeocodeResult } from '@shared/profile';
import { initI18n } from '../../i18n';
import { apiError, bodyOf, calls, json, mockApi, openAt, PLACE } from '../../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
});

const PHONE = '+39 081 5550123';
const SITE = 'https://www.locale.example/';
const VENUE: GeocodeResult = {
  label: 'Da Michele, Via Cesare Sersale 1, Napoli',
  name: 'Da Michele',
  kind: 'amenity:restaurant',
  cuisine: 'pizza',
  lat: 40.8,
  lng: 14.2,
  city: 'Napoli',
  address: 'Via Cesare Sersale 1',
  source: 'overture',
};

describe('Contacts in the page of a place', () => {
  it('calls, opens the website, and always has the hours on Google Maps', async () => {
    mockApi({ 'GET /api/places/p1': () => json({ ...PLACE, phone: PHONE, website: SITE }) });
    openAt('/luoghi/p1');
    expect(await screen.findByRole('link', { name: /Telefono/ })).toHaveAttribute('href', 'tel:+390815550123');
    const site = screen.getByRole('link', { name: /^Sito/ });
    expect(site).toHaveAttribute('href', SITE);
    expect(site).toHaveTextContent('locale.example');
    expect(screen.getByRole('link', { name: /Orari/ }).getAttribute('href')).toContain('google');
  });

  it('without them only the hours are left, and nothing in the trash', async () => {
    mockApi({ 'GET /api/places/p1': () => json(PLACE) });
    openAt('/luoghi/p1');
    expect(await screen.findByRole('link', { name: /Orari/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Telefono|^Sito/ })).not.toBeInTheDocument();
  });

  it('are not shown for a place in the trash', async () => {
    mockApi({ 'GET /api/places/p1': () => json({ ...PLACE, phone: PHONE, deletedAt: PLACE.createdAt }) });
    openAt('/luoghi/p1');
    expect(await screen.findByText('Questo luogo è nel cestino.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Telefono|Orari/ })).not.toBeInTheDocument();
  });
});

describe('Contacts in the form', () => {
  it('a venue picked from the lookup fills them, another replaces them, but never what was typed', async () => {
    const results = [
      { ...VENUE, phone: PHONE, website: SITE },
      { ...VENUE, name: 'Altro', label: 'Altro, Napoli', lat: 41 },
    ];
    mockApi({ 'GET /api/geocode': () => json({ results }) });
    openAt('/aggiungi');
    const pick = async (name: RegExp) => {
      const box = await screen.findByRole('searchbox', { name: 'Cerca il locale' });
      await userEvent.clear(box);
      await userEvent.type(box, 'da michele{Enter}');
      await userEvent.click(await screen.findByRole('button', { name }));
      await waitFor(() => expect(screen.queryByRole('button', { name })).not.toBeInTheDocument());
    };
    await pick(/Cesare Sersale/);
    const phone = screen.getByRole('textbox', { name: 'Telefono' });
    const site = screen.getByRole('textbox', { name: 'Sito' });
    expect(phone).toHaveValue(PHONE);
    expect(site).toHaveValue(SITE);
    expect(screen.getByText('Compilati da soli: controlla che siano giusti.')).toBeInTheDocument();
    // A new place has the lookup at the top instead.
    expect(screen.queryByRole('button', { name: 'Cerca telefono e sito' })).not.toBeInTheDocument();

    await userEvent.clear(phone);
    await userEvent.type(phone, '081 999');
    await pick(/Altro/);
    expect(phone).toHaveValue('081 999');
    expect(site).toHaveValue('');
    expect(screen.queryByText('Compilati da soli: controlla che siano giusti.')).not.toBeInTheDocument();
  }, 30_000);

  it('a saved place looks for them by name and city, and saves the ones chosen', async () => {
    const fetchMock = mockApi({
      'GET /api/places/p1': () => json({ ...PLACE, coords: { lat: 40.84, lng: 14.25 } }),
      'GET /api/geocode': () =>
        json({
          results: [
            { ...VENUE, name: 'Vuoto', label: 'Vuoto' },
            { ...VENUE, phone: PHONE },
          ],
        }),
      'PUT /api/places/p1': () => json(PLACE),
    });
    openAt('/luoghi/p1/modifica');
    await userEvent.click(await screen.findByRole('button', { name: 'Cerca telefono e sito' }));
    const found = await screen.findByRole('button', { name: /081 5550123/ });
    expect(screen.queryByRole('button', { name: /Vuoto/ })).not.toBeInTheDocument();
    const sent = new URL(String(calls(fetchMock, 'GET', '/api/geocode')[0]![0]), window.location.href).searchParams;
    expect([sent.get('q'), sent.get('lat')]).toEqual(['Da Michele Napoli', '40.84']);
    await userEvent.click(found);
    const phone = screen.getByRole('textbox', { name: 'Telefono' });
    expect(phone).toHaveValue(PHONE);
    expect(phone).toHaveFocus();
    await userEvent.type(screen.getByRole('textbox', { name: 'Sito' }), 'www.locale.example');
    expect(screen.queryByRole('button', { name: 'Cerca telefono e sito' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Salva' }));
    await waitFor(() => expect(calls(fetchMock, 'PUT', '/api/places/p1')).toHaveLength(1));
    expect(bodyOf(calls(fetchMock, 'PUT', '/api/places/p1')[0]![1])).toMatchObject({
      phone: PHONE,
      website: 'www.locale.example',
    });
  }, 30_000);

  it('looking for the missing website never touches the phone already there', async () => {
    const other = { ...VENUE, name: 'Solo telefono', label: 'Solo telefono', phone: '081 1' };
    mockApi({
      'GET /api/places/p1': () => json({ ...PLACE, phone: '081 777' }),
      'GET /api/geocode': () => json({ results: [other, { ...VENUE, phone: PHONE, website: SITE }] }),
    });
    openAt('/luoghi/p1/modifica');
    await userEvent.click(await screen.findByRole('button', { name: 'Cerca telefono e sito' }));
    const found = await screen.findByRole('button', { name: /locale\.example/ });
    // It has nothing that is missing here.
    expect(screen.queryByRole('button', { name: /Solo telefono/ })).not.toBeInTheDocument();
    await userEvent.click(found);
    expect(screen.getByRole('textbox', { name: 'Telefono' })).toHaveValue('081 777');
    const site = screen.getByRole('textbox', { name: 'Sito' });
    expect(site).toHaveValue(SITE);
    expect(site).toHaveFocus();
    expect(screen.getByText('Compilati da soli: controlla che siano giusti.')).toBeInTheDocument();
  }, 30_000);

  it('says when nothing is found or the search fails, and marks a wrong website', async () => {
    let n = 0;
    mockApi({
      'GET /api/places/p1': () => json({ ...PLACE, name: 'Bo', city: null }),
      'GET /api/geocode': () => (++n === 1 ? apiError(503, 'geocoder_unavailable') : json({ results: [VENUE] })),
    });
    openAt('/luoghi/p1/modifica');
    const search = await screen.findByRole('button', { name: 'Cerca telefono e sito' });
    await userEvent.click(search);
    expect(await screen.findByText('Scrivi almeno 3 caratteri.')).toBeInTheDocument();
    expect(n).toBe(0);
    await userEvent.type(screen.getByRole('textbox', { name: 'Nome' }), 'ttega');
    await userEvent.click(search);
    await waitFor(() => expect(n).toBe(1));
    await waitFor(() => expect(search).toBeEnabled());
    await userEvent.click(search);
    expect(await screen.findByText('Nessun telefono o sito trovato per questo locale.')).toBeInTheDocument();

    const site = screen.getByRole('textbox', { name: 'Sito' });
    await userEvent.type(site, 'non un sito');
    await userEvent.click(screen.getByRole('button', { name: 'Salva' }));
    const form = site.closest('form')!;
    expect(await within(form).findByText(/indirizzo web valido/)).toBeInTheDocument();
    expect(site).toHaveFocus();
  }, 30_000);
});
