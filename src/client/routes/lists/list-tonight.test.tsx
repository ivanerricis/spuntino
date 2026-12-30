import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ListPlaceDto } from '@shared/lists';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../../i18n';
import { CATEGORIES, json, mockApi, noContent, openAt } from '../../test/harness';
import { CIBO, DETAIL, PIZZERIA, reset, row } from '../../test/lists';

beforeAll(async () => {
  initI18n('it');
  await import('.');
}, 60_000);
afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

const GELATERIA = CATEGORIES[2]!.id;
const PLACES: ListPlaceDto[] = [
  row({ id: 'r1', name: 'Osteria Nuova', categoryId: CIBO, city: 'Bologna' }),
  row({ id: 'r2', name: 'Forno Spighe', city: 'Napoli' }),
  // The same city written another way is one choice.
  row({ id: 'r3', name: 'Gelato Fiore', categoryId: GELATERIA, city: 'napoli' }),
  row({
    id: 'r4',
    name: 'Pizzeria Luna',
    categoryId: PIZZERIA,
    city: 'Napoli',
    tried: true,
    opinions: [{ userId: 'u2', rating: 4, visitCount: 1 }],
  }),
];

const api = (items: ListPlaceDto[]) =>
  mockApi({
    'GET /api/lists/l1': () => json(DETAIL),
    'GET /api/lists/l1/places': () => json({ items, counts: { tried: items.filter((p) => p.tried).length, toTry: 0 } }),
    'POST /api/lists/l1/seen': () => noContent(),
  });

const open = async () => {
  const button = await screen.findByRole('button', { name: 'Dove mangio stasera?' });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  return within(await screen.findByRole('dialog', { name: 'Dove mangio stasera?' }));
};
type Sheet = Awaited<ReturnType<typeof open>>;
/** The name on the card. */
const picked = (sheet: Sheet) => sheet.getByRole('link', { name: 'Apri la scheda' }).getAttribute('href');
const choose = async (sheet: Sheet, label: string, option: string) => {
  await userEvent.click(sheet.getByRole('combobox', { name: label }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
};
const options = async (sheet: Sheet, label: string) => {
  await userEvent.click(sheet.getByRole('combobox', { name: label }));
  const names = (await screen.findAllByRole('option')).map((o) => o.textContent);
  await userEvent.keyboard('{Escape}');
  return names;
};

describe('Dove mangio stasera? in a shared list', () => {
  it('starts from the places to try, without asking the server, and never repeats the last one', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const fetchMock = api(PLACES);
    openAt('/liste/l1');
    const sheet = await open();
    expect(sheet.getByText('Un luogo a caso da Noi due.')).toBeInTheDocument();
    expect(sheet.getByRole('radio', { name: 'Da provare' })).toBeChecked();
    expect(picked(sheet)).toBe('/liste/l1/luoghi/r1');
    expect(sheet.getByText('Nessuna opinione ancora')).toBeInTheDocument();
    expect(sheet.getByRole('link', { name: /^Portami lì/ })).toHaveAttribute('href', expect.stringContaining('maps'));

    await userEvent.click(sheet.getByRole('button', { name: 'Un altro' }));
    expect(picked(sheet)).toBe('/liste/l1/luoghi/r2');
    await userEvent.click(sheet.getByRole('button', { name: 'Un altro' }));
    expect(picked(sheet)).toBe('/liste/l1/luoghi/r1');

    // Opened again: not the one just seen.
    await userEvent.click(sheet.getByRole('button', { name: 'Chiudi' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(picked(await open())).toBe('/liste/l1/luoghi/r2');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/pick'))).toBe(false);
  });

  it('shows the opinions of a tried place, and says when it is the only one', async () => {
    api(PLACES);
    openAt('/liste/l1?stato=da-provare');
    const sheet = await open();
    await userEvent.click(sheet.getByRole('radio', { name: 'Provati' }));
    expect(picked(sheet)).toBe('/liste/l1/luoghi/r4');
    expect(sheet.getByText('Voto di Marta: 4')).toBeInTheDocument();
    expect(sheet.getByText("È l'unico che corrisponde.")).toBeInTheDocument();
    expect(sheet.getByRole('button', { name: 'Un altro' })).toBeDisabled();
  });

  it('offers only the categories and cities of the list; a macro takes its subcategories with it', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    api(PLACES);
    openAt('/liste/l1');
    const sheet = await open();
    expect(await options(sheet, 'Categoria')).toEqual(['Tutte le categorie', 'Tutto in Cibo', 'Pizzeria', 'Gelateria']);
    expect(await options(sheet, 'Città')).toEqual(['Tutte le città', 'Bologna', 'napoli']);

    await choose(sheet, 'Categoria', 'Gelateria');
    expect(picked(sheet)).toBe('/liste/l1/luoghi/r3');
    await choose(sheet, 'Categoria', 'Tutto in Cibo');
    expect(picked(sheet)).toBe('/liste/l1/luoghi/r1');
    await choose(sheet, 'Città', 'napoli');
    expect(picked(sheet)).toBe('/liste/l1/luoghi/r2');
    await userEvent.click(sheet.getByRole('button', { name: 'Un altro' }));
    expect(picked(sheet)).toBe('/liste/l1/luoghi/r3');

    await choose(sheet, 'Città', 'Bologna');
    expect(picked(sheet)).toBe('/liste/l1/luoghi/r1');
    await userEvent.click(sheet.getByRole('radio', { name: 'Provati' }));
    expect(sheet.getByText('Nessun luogo provato con questi filtri.')).toBeInTheDocument();
    expect(sheet.getByRole('button', { name: 'Un altro' })).toBeDisabled();
  });

  it('starts from the tried ones when nothing is left to try, and says when there is nothing to try', async () => {
    api([PLACES[3]!]);
    openAt('/liste/l1');
    const sheet = await open();
    expect(sheet.getByRole('radio', { name: 'Provati' })).toBeChecked();
    await userEvent.click(sheet.getByRole('radio', { name: 'Da provare' }));
    expect(sheet.getByText('Nessun luogo da provare con questi filtri.')).toBeInTheDocument();
  });

  it('has no dice nor map while the list is empty, even from a link to the map', async () => {
    api([]);
    openAt('/liste/l1?vista=mappa');
    expect(await screen.findByRole('heading', { name: 'La lista è vuota' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dove mangio stasera?' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Elenco' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Aggiungi luoghi' })).toBeInTheDocument();
  });
});
