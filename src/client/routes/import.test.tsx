import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PlaceImportInput } from '@shared/places';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../i18n';
import { readGoogleExport, type ImportedPlace } from '../lib/google-import';
import { CATEGORIES, apiError, bodyOf, calls, json, mockApi, openAt } from '../test/harness';
import { hasUnsaved } from '@/lib/unsaved';

// The reader has tests of its own, on real files: here only its answer counts.
vi.mock('../lib/google-import', () => ({ readGoogleExport: vi.fn() }));
const reader = vi.mocked(readGoogleExport);

beforeAll(() => {
  initI18n('it');
});
beforeEach(() => {
  window.scrollTo = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  reader.mockReset();
  window.history.pushState({}, '', '/');
});

const byKey = (key: string) => CATEGORIES.find((c) => c.nameKey === key)!.id;
const place = (name: string, more: Partial<ImportedPlace> = {}): ImportedPlace => ({
  name,
  notes: '',
  mapUrl: 'https://maps.example/x',
  address: '',
  city: '',
  coords: null,
  ...more,
});
const LIST = [
  place('Già salvato'),
  place('Pizzeria Sole', { coords: { lat: 44.49, lng: 11.34 }, city: 'Bologna' }),
  place('Da Gino', { notes: 'Consigliato da Marta' }),
];

let next = 0;
function api(existing: (name: string) => boolean = (name) => name === 'Già salvato', fail = () => false) {
  return mockApi({
    'POST /api/places/import/check': (init) =>
      json({ existing: (bodyOf(init) as PlaceImportInput).items.map((i) => existing(i.name)) }),
    'POST /api/places/import': (init) =>
      fail()
        ? apiError(400, 'validation')
        : json(
            {
              items: (bodyOf(init) as PlaceImportInput).items.map((i) => ({
                id: `n${next++}`,
                name: i.name,
                hasCoords: Boolean(i.coords),
              })),
            },
            201,
          ),
  });
}
const sent = (fetchMock: ReturnType<typeof mockApi>) =>
  calls(fetchMock, 'POST', '/api/places/import').map(([, init]) => (bodyOf(init) as PlaceImportInput).items);
const load = async () => {
  const input = await screen.findByLabelText('Scegli il file', { selector: 'input' });
  await userEvent.upload(input, new File(['x'], 'takeout.zip', { type: 'application/zip' }));
};
const pickForAll = async (name: string) => {
  await userEvent.click(screen.getByRole('combobox', { name: 'Categoria per tutti' }));
  await userEvent.click(await screen.findByRole('option', { name }));
};

describe('Import from Google Maps', () => {
  it('takes the places not there yet, with the category for all or the one of the place', async () => {
    const fetchMock = api();
    reader.mockResolvedValue([{ name: 'Vuoi andarci', places: LIST }]);
    openAt('/importa');
    await load();
    expect(await screen.findByRole('heading', { name: 'Scegli cosa importare' })).toBeInTheDocument();
    // The choices are only on this page: a new version of the app waits.
    expect(hasUnsaved()).toBe(true);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Già salvato/ })).not.toBeChecked());
    expect(screen.getByText('2 scelti su 3')).toBeInTheDocument();
    // The name says what the first is; the other waits for the category.
    expect(screen.getByRole('combobox', { name: 'Categoria di Pizzeria Sole' })).toHaveTextContent('Pizzeria');

    await userEvent.click(screen.getByRole('button', { name: 'Importa 2 luoghi' }));
    expect(screen.getByText('Scegli una categoria.')).toBeInTheDocument();
    expect(sent(fetchMock)).toEqual([]);

    await pickForAll('Gelateria');
    await userEvent.click(screen.getByRole('button', { name: 'Importa 2 luoghi' }));
    expect(await screen.findByRole('heading', { name: '2 luoghi aggiunti' })).toBeInTheDocument();
    expect(sent(fetchMock)).toEqual([
      [
        { ...LIST[1], categoryId: byKey('categories.pizzeria') },
        { ...LIST[2], categoryId: byKey('categories.gelateria') },
      ],
    ]);
    expect(screen.getByRole('link', { name: 'Vai a Da visitare' })).toHaveAttribute('href', '/da-visitare');
    await userEvent.click(screen.getByRole('button', { name: 'Vedi il luogo senza posizione' }));
    expect(screen.getByRole('link', { name: 'Da Gino' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/luoghi\/n\d+\/modifica$/),
    );
  }, 30_000);

  it('changes one category, clears and chooses all, and goes on to another list', async () => {
    const fetchMock = api(() => false);
    reader.mockResolvedValue([
      { name: 'Vuoi andarci', places: LIST },
      { name: null, places: [place('Con stella')] },
    ]);
    openAt('/importa');
    await load();
    await userEvent.click(await screen.findByRole('radio', { name: /Con la stella/ }));
    expect(screen.getByText('1 scelto su 1')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Togli tutti' }));
    expect(screen.getByRole('button', { name: 'Importa 0 luoghi' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Scegli tutti' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Categoria di Con stella' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Gelateria' }));
    await userEvent.click(screen.getByRole('button', { name: 'Importa 1 luogo' }));
    expect(await screen.findByRole('heading', { name: '1 luogo aggiunto' })).toBeInTheDocument();
    expect(sent(fetchMock)[0]![0]).toMatchObject({ categoryId: byKey('categories.gelateria') });

    await userEvent.click(screen.getByRole('button', { name: "Importa un'altra lista" }));
    expect(await screen.findByRole('radio', { name: /Vuoi andarci/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Scegli un altro file' }));
    expect(await screen.findByText('Vai a Google Takeout')).toBeInTheDocument();
  }, 30_000);

  it('sends a long list in parts, and after an error goes on from where it stopped', async () => {
    let call = 0;
    const fetchMock = api(
      () => false,
      () => ++call === 2,
    );
    reader.mockResolvedValue([
      { name: 'Lunga', places: Array.from({ length: 130 }, (_, i) => place(`Pizzeria ${i}`)) },
    ]);
    openAt('/importa');
    await load();
    const list = within(await screen.findByRole('main')).getAllByRole('checkbox');
    expect(list).toHaveLength(50);
    await userEvent.click(screen.getByRole('button', { name: 'Mostra altri 50 luoghi' }));
    await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(100));

    await userEvent.click(screen.getByRole('button', { name: 'Importa 130 luoghi' }));
    expect(await screen.findByText(/100 luoghi sono stati importati, gli altri no/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Importa 30 luoghi' }));
    expect(await screen.findByRole('heading', { name: '130 luoghi aggiunti' })).toBeInTheDocument();
    expect(sent(fetchMock).map((items) => [items.length, items[0]!.name])).toEqual([
      [100, 'Pizzeria 0'],
      [30, 'Pizzeria 100'],
      [30, 'Pizzeria 100'],
    ]);
  }, 60_000);

  it('says when the file cannot be read or has nothing to import', async () => {
    api();
    reader.mockRejectedValueOnce(new Error('not a zip')).mockResolvedValueOnce([]);
    openAt('/importa');
    await load();
    expect(await screen.findByRole('alert')).toHaveTextContent('Non riesco a leggere questo file.');
    await load();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('non ci sono luoghi salvati'));
  });
});
