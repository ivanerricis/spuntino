import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n, { initI18n } from '../i18n';
import { ADMIN, CATEGORIES, apiError, bodyOf, calls, json, mockApi, noContent, openAt } from '../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  act(() => void toast.dismiss());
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

  it('with no categories of mine, explains and offers to create one', async () => {
    mockApi({ 'GET /api/categories': () => json({ categories: [CIBO, PIZZA, GELATO] }) });
    openAt('/impostazioni/categorie');
    expect(await screen.findByText('Ancora nessuna categoria tua')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Nuova categoria' }));
    expect(await screen.findByRole('dialog', { name: 'Nuova categoria' })).toBeInTheDocument();
  });

  it('renames, archives, brings back and deletes an unused category', async () => {
    let archived = false;
    const fetchMock = mockApi({
      'GET /api/categories': () => json({ categories: [CIBO, PIZZA, { ...MINE, archived }] }),
      [`PATCH /api/categories/personal/${MINE.id}`]: (init) => {
        const body = bodyOf(init) as { archived?: boolean };
        if (body.archived !== undefined) archived = body.archived;
        return json({ ...MINE, archived, ...body });
      },
      [`DELETE /api/categories/personal/${MINE.id}`]: () => noContent(),
    });
    openAt('/impostazioni/categorie');

    await userEvent.click(await screen.findByRole('button', { name: 'Modifica Sushi bar' }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByRole('textbox', { name: 'Nome' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Sushi');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salva' }));
    await waitFor(() =>
      expect(bodyOf(calls(fetchMock, 'PATCH', `/api/categories/personal/${MINE.id}`)[0]![1])).toMatchObject({
        name: 'Sushi',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: 'Archivia Sushi bar' }));
    expect(await screen.findByText(/Categoria archiviata/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Ripristina Sushi bar' }));
    expect(await screen.findByText('Categoria di nuovo disponibile')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Elimina Sushi bar' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Eliminare Sushi bar?' });
    expect(within(confirm).getByText('La categoria verrà eliminata. Non si può annullare.')).toBeInTheDocument();
    await userEvent.click(within(confirm).getByRole('button', { name: 'Elimina' }));
    expect(await screen.findByText('Categoria eliminata')).toBeInTheDocument();
    expect(calls(fetchMock, 'DELETE', `/api/categories/personal/${MINE.id}`)).toHaveLength(1);
  });

  it('shows the error when archiving fails', async () => {
    mockApi({ [`PATCH /api/categories/personal/${MINE.id}`]: () => apiError(404, 'not_found') });
    openAt('/impostazioni/categorie');
    await userEvent.click(await screen.findByRole('button', { name: 'Archivia Sushi bar' }));
    expect(await screen.findByText('Non trovato: forse è stato eliminato.')).toBeInTheDocument();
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

  it('moves the places of a category to another one, and deletes a category after confirming', async () => {
    const common = CATEGORIES.filter((c) => c.kind === 'common');
    const fetchMock = mockApi(
      {
        'GET /api/admin/categories': () => json({ categories: common }),
        [`POST /api/admin/categories/${PIZZA.id}/move-places`]: () => noContent(),
        [`DELETE /api/admin/categories/${GELATO.id}`]: () => noContent(),
      },
      ADMIN,
    );
    openAt('/impostazioni/categorie-comuni');
    await userEvent.click(await screen.findByRole('button', { name: 'Altre azioni per Pizzeria' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Sposta i luoghi' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sposta i luoghi di Pizzeria' });
    expect(within(dialog).getByText("Sposta 1 luogo in un'altra categoria.")).toBeInTheDocument();
    const move = within(dialog).getByRole('button', { name: 'Sposta' });
    expect(move).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Nuova categoria' }));
    await userEvent.click(await screen.findByRole('option', { name: /Gelateria/ }));
    await userEvent.click(move);
    expect(await screen.findByText('1 luogo spostato')).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'POST', `/api/admin/categories/${PIZZA.id}/move-places`)[0]![1])).toEqual({
      targetId: GELATO.id,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: 'Altre azioni per Gelateria' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Elimina' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Eliminare Gelateria?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Elimina' }));
    await waitFor(() => expect(calls(fetchMock, 'DELETE', `/api/admin/categories/${GELATO.id}`)).toHaveLength(1));
    expect(await screen.findByText('Categoria eliminata')).toBeInTheDocument();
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

describe('Shared categories: dialogs that cannot complete', () => {
  it('the new category dialog asks for a name, shows what the server refuses, and closes on Annulla', async () => {
    let refusals = 0;
    const fetchMock = mockApi(
      {
        'GET /api/admin/categories': () => json({ categories: [CIBO] }),
        'POST /api/admin/categories': () =>
          ++refusals === 1 ? apiError(400, 'validation', { name: 'auth.errors.required' }) : apiError(404, 'not_found'),
      },
      ADMIN,
    );
    openAt('/impostazioni/categorie-comuni');
    await userEvent.click(await screen.findByRole('button', { name: 'Nuova macro-categoria' }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByRole('textbox', { name: 'Nome in italiano' });
    const save = within(dialog).getByRole('button', { name: 'Salva' });
    await userEvent.click(save);
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(calls(fetchMock, 'POST', '/api/admin/categories')).toHaveLength(0);

    await userEvent.type(name, 'Musei');
    await userEvent.click(save);
    await waitFor(() => expect(name).toHaveAttribute('aria-invalid', 'true'));
    await userEvent.click(save);
    expect((await screen.findAllByText('Non trovato: forse è stato eliminato.')).length).toBeGreaterThan(0);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('a refused move says why and keeps the dialog open until Annulla', async () => {
    const common = CATEGORIES.filter((c) => c.kind === 'common');
    mockApi(
      {
        'GET /api/admin/categories': () => json({ categories: common }),
        [`POST /api/admin/categories/${PIZZA.id}/move-places`]: () => apiError(404, 'not_found'),
      },
      ADMIN,
    );
    openAt('/impostazioni/categorie-comuni');
    await userEvent.click(await screen.findByRole('button', { name: 'Altre azioni per Pizzeria' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Sposta i luoghi' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sposta i luoghi di Pizzeria' });
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Nuova categoria' }));
    await userEvent.click(await screen.findByRole('option', { name: /Gelateria/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sposta' }));
    expect((await screen.findAllByText('Non trovato: forse è stato eliminato.')).length).toBeGreaterThan(0);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('Editing a built-in shared category', () => {
  /** Opens the dialog of the built-in "Gelateria" and returns the dialog with what will be PATCHed. */
  async function editGelateria(lang: 'it' | 'en') {
    const fetchMock = mockApi(
      {
        'GET /api/admin/categories': () => json({ categories: [CIBO, GELATO] }),
        [`PATCH /api/admin/categories/${GELATO.id}`]: (init) => json({ ...GELATO, ...(bodyOf(init) as object) }),
      },
      { ...ADMIN, locale: lang },
    );
    await i18n.changeLanguage(lang);
    openAt('/impostazioni/categorie-comuni');
    await userEvent.click(await screen.findByRole('button', { name: /(azioni|actions).*(Gelateria|Ice cream shop)/i }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /^(Modifica|Edit)$/ }));
    const dialog = await screen.findByRole('dialog');
    const [name, nameEn] = within(dialog).getAllByRole('textbox') as [HTMLInputElement, HTMLInputElement];
    const save = () => userEvent.click(within(dialog).getByRole('button', { name: /^(Salva|Save)$/ }));
    const sent = async () => {
      const path = `/api/admin/categories/${GELATO.id}`;
      await waitFor(() => expect(calls(fetchMock, 'PATCH', path)).toHaveLength(1));
      return bodyOf(calls(fetchMock, 'PATCH', path)[0]![1]);
    };
    return { dialog, name, nameEn, save, sent };
  }

  it('changing only the icon sends only the icon, so the translation stays', async () => {
    const { dialog, save, sent } = await editGelateria('it');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Museo' }));
    await save();
    expect(await sent()).toEqual({ icon: 'Bank' });
  });

  it('shows each language in its own field, also with the app in English', async () => {
    const { name, nameEn, save, sent } = await editGelateria('en');
    expect(name).toHaveValue('Gelateria');
    expect(nameEn).toHaveValue('Ice cream shop');
    await userEvent.type(name, ' ');
    await save();
    expect(await sent()).toEqual({ icon: 'IceCream' });
  });

  it('changing only the English name sends both names', async () => {
    const { nameEn, save, sent } = await editGelateria('it');
    await userEvent.clear(nameEn);
    await userEvent.type(nameEn, 'Gelato shop');
    await save();
    expect(await sent()).toEqual({ name: 'Gelateria', nameEn: 'Gelato shop', icon: 'IceCream' });
  });
});
