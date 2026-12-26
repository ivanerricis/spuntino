/// <reference types="node" />
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../components/error-screen';
import i18n, { initI18n } from '../i18n';
import { ADMIN, CATEGORIES, PLACE, apiError, calls, json, mockApi, noContent, openAt, summary } from '../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  act(() => void toast.dismiss());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

const list = (...places: (typeof PLACE)[]) =>
  json({ items: places.map(summary), total: places.length, counts: { toVisit: places.length, visited: 0 } });
/** A response the test sends when it wants to. */
function later() {
  let send!: (res: Response) => void;
  const response = new Promise<Response>((resolve) => (send = resolve));
  return { response, send: (res: Response) => act(async () => send(res)) };
}
const lastPlacesQuery = (fetchMock: ReturnType<typeof mockApi>) =>
  new URL(String(calls(fetchMock, 'GET', '/api/places').at(-1)![0]), 'http://localhost').searchParams;

describe('Logout', () => {
  it('stays signed in when the server could not end the session, and can be tried again', async () => {
    let fail = true;
    const fetchMock = mockApi({ 'POST /api/auth/logout': () => (fail ? apiError(500, 'internal') : noContent()) });
    openAt('/impostazioni');
    const button = await screen.findByRole('button', { name: 'Esci' });
    await userEvent.click(button);
    expect(await screen.findByText('Non sei uscito: riprova.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Impostazioni' })).toBeInTheDocument();
    expect(button).toBeEnabled();

    fail = false;
    await userEvent.click(button);
    expect(await screen.findByRole('heading', { name: 'Bentornato!' })).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/auth/logout')).toHaveLength(2);
  });

  it('a session already gone on the server counts as signed out', async () => {
    mockApi({ 'POST /api/auth/logout': () => apiError(401, 'auth.unauthenticated') });
    openAt('/impostazioni');
    await userEvent.click(await screen.findByRole('button', { name: 'Esci' }));
    expect(await screen.findByRole('heading', { name: 'Bentornato!' })).toBeInTheDocument();
  });
});

describe('Place form: unsaved changes', () => {
  const openForm = async () => {
    mockApi({ 'GET /api/places': () => list() });
    openAt('/');
    await userEvent.click((await screen.findAllByRole('link', { name: 'Aggiungi' }))[0]!);
    return screen.findByRole('textbox', { name: 'Nome' });
  };
  const closingIsStopped = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  const settings = () => screen.getAllByRole('link', { name: 'Impostazioni' })[0]!;

  it('asks before a link, the back button or closing the tab throws away what was typed', async () => {
    const name = await openForm();
    expect(closingIsStopped()).toBe(false);
    await userEvent.type(name, 'Sorbillo');
    expect(closingIsStopped()).toBe(true);

    act(() => window.history.back());
    let dialog = await screen.findByRole('alertdialog', { name: 'Uscire senza salvare?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resta qui' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(window.location.pathname).toBe('/aggiungi');
    expect(name).toHaveValue('Sorbillo');

    await userEvent.click(settings());
    await screen.findByRole('alertdialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());

    act(() => window.history.back());
    dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Esci senza salvare' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Nome' })).not.toBeInTheDocument());
    expect(closingIsStopped()).toBe(false);
  });

  it('an untouched form is left without questions', async () => {
    await openForm();
    await userEvent.click(settings());
    expect(await screen.findByRole('heading', { name: 'Impostazioni' })).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('a saved form moves on without questions', async () => {
    const created = { ...PLACE, id: 'p9' };
    mockApi({ 'POST /api/places': () => json(created, 201), 'GET /api/places/p9': () => json(created) });
    openAt('/aggiungi');
    await userEvent.type(await screen.findByRole('textbox', { name: 'Nome' }), 'Sorbillo');
    await userEvent.click(screen.getByRole('combobox', { name: /Categoria/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Pizzeria/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Salva il luogo' }));
    await waitFor(() => expect(window.location.pathname).toBe('/luoghi/p9'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe('Places list filters', () => {
  it('does not show or apply a rating filter on places still to visit', async () => {
    const fetchMock = mockApi({ 'GET /api/places': () => list(PLACE) });
    openAt('/da-visitare?voto=4');
    expect(await screen.findByText('Da Michele')).toBeInTheDocument();
    expect(lastPlacesQuery(fetchMock).get('minRating')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Filtri attivi' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filtri' })).toBeInTheDocument();

    // Applying other filters there does not drop the rating from the address.
    await userEvent.click(screen.getByRole('button', { name: 'Filtri' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mostra i risultati' }));
    expect(new URLSearchParams(window.location.search).get('voto')).toBe('4');
  });

  it('keeps the list, marked busy, while a filter loads and drops it if that fails', async () => {
    const next = later();
    mockApi({
      'GET /api/places': (_, url) => (url.searchParams.get('status') ? next.response : list(PLACE)),
    });
    openAt('/');
    await screen.findByText('Da Michele');
    await userEvent.click(screen.getByRole('radio', { name: /^Visitati/ }));
    expect(screen.getByText('Da Michele')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'I tuoi luoghi' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Aggiornamento dell’elenco…')).toBeInTheDocument();

    await next.send(apiError(400, 'validation'));
    expect(await screen.findByRole('button', { name: 'Riprova' })).toBeInTheDocument();
    expect(screen.queryByText('Da Michele')).not.toBeInTheDocument();
  });

  it('does not flash "no places" when an empty result is being replaced', async () => {
    const next = later();
    mockApi({
      'GET /api/places': (_, url) => (url.searchParams.get('status') ? list() : next.response),
    });
    openAt('/?stato=visited');
    expect(await screen.findByText('Nessun luogo trovato')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: /^Tutti/ }));
    expect(screen.queryByText('Nessun luogo trovato')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Aggiungi il primo luogo' })).not.toBeInTheDocument();
    await next.send(list(PLACE));
    expect(await screen.findByText('Da Michele')).toBeInTheDocument();
  });
});

describe('Common categories', () => {
  const common = CATEGORIES.filter((c) => c.kind === 'common');
  const PIZZA = common[1]!;

  it('takes one move at a time and keeps the focus on the arrow', async () => {
    const save = later();
    let order = common;
    const fetchMock = mockApi(
      {
        'GET /api/admin/categories': () => json({ categories: order }),
        'PUT /api/admin/categories/order': () => save.response,
      },
      ADMIN,
    );
    openAt('/impostazioni/categorie-comuni');
    const down = await screen.findByRole('button', { name: 'Sposta Pizzeria giù' });
    act(() => down.focus());
    // Two taps before anything is rendered again.
    act(() => {
      down.click();
      down.click();
    });
    await waitFor(() => expect(down).toHaveAttribute('aria-disabled', 'true'));
    await userEvent.keyboard('{Enter}');
    expect(calls(fetchMock, 'PUT', '/api/admin/categories/order')).toHaveLength(1);
    expect(down).toHaveFocus();

    order = common.map((c) => (c.id === PIZZA.id ? { ...c, sortOrder: 3 } : c));
    await save.send(noContent());
    // Now last: the arrow is off but still holds the focus.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Sposta Gelateria su' })).toHaveAttribute('aria-disabled', 'true'),
    );
    const moved = screen.getByRole('button', { name: 'Sposta Pizzeria giù' });
    expect(moved).toHaveAttribute('aria-disabled', 'true');
    expect(moved).toHaveFocus();
    await userEvent.click(moved);
    expect(calls(fetchMock, 'PUT', '/api/admin/categories/order')).toHaveLength(1);
  });

  it('a failed move says why and can be repeated', async () => {
    const fetchMock = mockApi(
      {
        'GET /api/admin/categories': () => json({ categories: common }),
        'PUT /api/admin/categories/order': () => apiError(500, 'internal'),
      },
      ADMIN,
    );
    openAt('/impostazioni/categorie-comuni');
    const up = await screen.findByRole('button', { name: 'Sposta Gelateria su' });
    await userEvent.click(up);
    await waitFor(() => expect(up).toHaveAttribute('aria-disabled', 'false'));
    await userEvent.click(up);
    await waitFor(() => expect(calls(fetchMock, 'PUT', '/api/admin/categories/order')).toHaveLength(2));
  });

  it('after moving places the lists of places are read again', async () => {
    const fetchMock = mockApi(
      {
        'GET /api/places': () => list(PLACE),
        'GET /api/admin/categories': () => json({ categories: common }),
        [`POST /api/admin/categories/${PIZZA.id}/move-places`]: () => noContent(),
      },
      ADMIN,
    );
    openAt('/');
    await screen.findByText('Da Michele');
    await userEvent.click(screen.getAllByRole('link', { name: 'Impostazioni' })[0]!);
    await userEvent.click(await screen.findByRole('link', { name: /Categorie comuni/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Altre azioni per Pizzeria' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Sposta i luoghi' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option', { name: 'Gelateria' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sposta' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const before = calls(fetchMock, 'GET', '/api/places').length;
    await userEvent.click(screen.getAllByRole('link', { name: 'Luoghi' })[0]!);
    await waitFor(() => expect(calls(fetchMock, 'GET', '/api/places').length).toBe(before + 1));
  });
});

describe('My categories', () => {
  it('after a change the lists of places are read again', async () => {
    const mine = CATEGORIES.find((c) => c.kind === 'personal')!;
    const fetchMock = mockApi({
      'GET /api/places': () => list(PLACE),
      [`PATCH /api/categories/personal/${mine.id}`]: () => json(mine),
    });
    openAt('/');
    await screen.findByText('Da Michele');
    const back = async () => {
      const before = calls(fetchMock, 'GET', '/api/places').length;
      await userEvent.click(screen.getAllByRole('link', { name: 'Luoghi' })[0]!);
      await waitFor(() => expect(calls(fetchMock, 'GET', '/api/places').length).toBe(before + 1));
    };
    const toCategories = async () => {
      await userEvent.click(screen.getAllByRole('link', { name: 'Impostazioni' })[0]!);
      await userEvent.click(await screen.findByRole('link', { name: /Le mie categorie/ }));
    };

    await toCategories();
    await userEvent.click(await screen.findByRole('button', { name: 'Archivia Sushi bar' }));
    await waitFor(() => expect(calls(fetchMock, 'PATCH', `/api/categories/personal/${mine.id}`)).toHaveLength(1));
    await back();

    await toCategories();
    await userEvent.click(await screen.findByRole('button', { name: 'Modifica Sushi bar' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Salva' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await back();
  });
});

describe('Undo after moving a place to the trash', () => {
  it('says when it fails and can be tried again', async () => {
    let fail = true;
    const fetchMock = mockApi({
      'GET /api/places': () => list(),
      'GET /api/places/p1': () => json(PLACE),
      'DELETE /api/places/p1': () => noContent(),
      'POST /api/places/p1/restore': () => (fail ? apiError(500, 'internal') : json(PLACE)),
    });
    openAt('/luoghi/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Sposta nel cestino' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Annulla' }));
    expect(await screen.findByText('Ripristino non riuscito. Il luogo è nel cestino.')).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Riprova' }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/places/p1/restore')).toHaveLength(2));
  });

  it('an expired session goes back to the sign-in screen', async () => {
    mockApi({
      'GET /api/places': () => list(),
      'GET /api/places/p1': () => json(PLACE),
      'DELETE /api/places/p1': () => noContent(),
      'POST /api/places/p1/restore': () => apiError(401, 'auth.unauthenticated'),
    });
    openAt('/luoghi/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Sposta nel cestino' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Annulla' }));
    expect(await screen.findByRole('heading', { name: 'Bentornato!' })).toBeInTheDocument();
  });
});

describe('Error screen', () => {
  it('replaces a page that fails to render, with reload and a way home', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // A broken answer makes the list fail while rendering.
    mockApi({ 'GET /api/places': () => json({ items: null, total: 1, counts: { toVisit: 1, visited: 0 } }) });
    openAt('/');
    expect(await screen.findByRole('heading', { name: 'Qualcosa è andato storto' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Vai alla pagina iniziale' })).toHaveAttribute('href', '/');
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload });
    await userEvent.click(screen.getByRole('button', { name: 'Ricarica' }));
    expect(reload).toHaveBeenCalled();
  });

  it('works without any provider, in English too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await i18n.changeLanguage('en');
    const Broken = (): never => {
      throw new Error('chunk gone');
    };
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });
});

describe('Compact density', () => {
  it('reduces the spacing of cards and stacks, never the height of controls', async () => {
    // vitest empties imported stylesheets, so the rules are read from disk.
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/client/styles/density.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.replace('@layer utilities {', '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
      selector: m[1]!.trim(),
      body: m[2]!,
    }));
    const styles = (el: Element) =>
      rules
        .filter((r) => el.matches(r.selector))
        .map((r) => r.body)
        .join('');

    mockApi({});
    openAt('/impostazioni');
    const language = (await screen.findByRole('heading', { name: 'Lingua' })).closest('[data-slot="card"]')!;
    const links = screen.getByRole('link', { name: /Aspetto/ });
    const stack = language.parentElement!.firstElementChild!;
    expect(styles(language)).toBe('');

    document.documentElement.dataset.density = 'compact';
    expect(styles(language)).toContain('padding-block');
    expect(styles(language)).toContain('padding-inline');
    expect(styles(language)).toContain('gap');
    // A card of rows keeps no padding of its own; its rows get shorter but stay above 44px.
    expect(styles(links.parentElement!)).not.toMatch(/padding|gap/);
    expect(styles(links)).toContain('min-height: 3.25rem');
    expect(styles(stack)).toContain('margin-block-end');
    expect(styles(screen.getByRole('button', { name: 'Esci' }))).toBe('');
    expect(css).not.toMatch(/(^|[;{\s])height:|--spacing|--control/);
    delete document.documentElement.dataset.density;
  });
});
