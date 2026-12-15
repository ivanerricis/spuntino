import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n, { initI18n } from '../i18n';
import { ADMIN, CATEGORIES, apiError, bodyOf, calls, json, mockApi, noContent, openAt } from '../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

const [CIBO, PIZZA, GELATO, MINE] = CATEGORIES as [
  (typeof CATEGORIES)[0],
  (typeof CATEGORIES)[0],
  (typeof CATEGORIES)[0],
  (typeof CATEGORIES)[0],
];

describe('My categories', () => {
  it('lists my categories and creates one with an icon', async () => {
    const fetchMock = mockApi({
      'POST /api/categories/personal': (init) =>
        json({ ...MINE, id: '0193a000-0000-7000-8000-0000000000aa', ...(bodyOf(init) as object) }, 201),
    });
    openAt('/impostazioni/categorie');
    expect(await screen.findByText('Sushi bar')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Nuova categoria' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nuova categoria' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Crea' }));
    expect(await within(dialog).findByText('Scrivi un nome.')).toBeInTheDocument();

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Nome' }), 'Ramen');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Ciotola' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Crea' }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/categories/personal')).toHaveLength(1));
    expect(bodyOf(calls(fetchMock, 'POST', '/api/categories/personal')[0]![1])).toMatchObject({
      name: 'Ramen',
      icon: 'BowlFood',
      parentId: CIBO.id,
    });
  });

  it('a category still in use cannot be deleted', async () => {
    mockApi({
      'GET /api/categories': () => json({ categories: [CIBO, PIZZA, { ...MINE, placeCount: 2 }] }),
      [`DELETE /api/categories/personal/${MINE.id}`]: () => apiError(409, 'category_in_use'),
    });
    openAt('/impostazioni/categorie');
    await userEvent.click(await screen.findByRole('button', { name: 'Elimina Sushi bar' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText(/Contiene ancora 2 luoghi/)).toBeInTheDocument();
  });
});

describe('Shared categories (admin)', () => {
  it('is refused to a non-admin', async () => {
    mockApi({});
    openAt('/impostazioni/categorie-comuni');
    expect(await screen.findByText('Solo gli amministratori possono gestire le categorie comuni.')).toBeInTheDocument();
  });

  it('reorders with the arrows and archives from the menu', async () => {
    const common = CATEGORIES.filter((c) => c.kind === 'common');
    const fetchMock = mockApi(
      {
        'GET /api/admin/categories': () => json({ categories: common }),
        'PUT /api/admin/categories/order': () => noContent(),
        [`PATCH /api/admin/categories/${GELATO.id}`]: () => json({ ...GELATO, archived: true }),
      },
      ADMIN,
    );
    openAt('/impostazioni/categorie-comuni');
    await userEvent.click(await screen.findByRole('button', { name: 'Sposta Gelateria su' }));
    await waitFor(() => expect(calls(fetchMock, 'PUT', '/api/admin/categories/order')).toHaveLength(1));
    expect(bodyOf(calls(fetchMock, 'PUT', '/api/admin/categories/order')[0]![1])).toEqual({
      parentId: CIBO.id,
      ids: [GELATO.id, PIZZA.id],
    });

    await userEvent.click(screen.getByRole('button', { name: 'Altre azioni per Gelateria' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Archivia' }));
    await waitFor(() => expect(calls(fetchMock, 'PATCH', `/api/admin/categories/${GELATO.id}`)).toHaveLength(1));
    expect(bodyOf(calls(fetchMock, 'PATCH', `/api/admin/categories/${GELATO.id}`)[0]![1])).toEqual({ archived: true });
  });

  it('creates a main category with Italian and English names', async () => {
    const fetchMock = mockApi(
      {
        'GET /api/admin/categories': () => json({ categories: [CIBO] }),
        'POST /api/admin/categories': (init) => json({ ...CIBO, id: 'x', ...(bodyOf(init) as object) }, 201),
      },
      ADMIN,
    );
    openAt('/impostazioni/categorie-comuni');
    await userEvent.click(await screen.findByRole('button', { name: 'Nuova macro-categoria' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Nome in italiano' }), 'Musei');
    await userEvent.type(within(dialog).getByLabelText(/Nome in inglese/), 'Museums');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Museo' }));
    await userEvent.click(within(dialog).getByRole('button', { name: /^(Crea|Salva)$/ }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/admin/categories')).toHaveLength(1));
    expect(bodyOf(calls(fetchMock, 'POST', '/api/admin/categories')[0]![1])).toMatchObject({
      parentId: null,
      name: 'Musei',
      nameEn: 'Museums',
      icon: 'Bank',
    });
  });
});
