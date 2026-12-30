import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../../i18n';
import { apiError, bodyOf, calls, json, mockApi, noContent, openAt, type Handler } from '../../test/harness';
import { AS_MEMBER, DETAIL, MARIO, PLACES, placeDetail, reset } from '../../test/lists';

beforeAll(async () => {
  initI18n('it');
  // The lazy chunk, loaded once here: its first import would eat the time of the first test.
  await import('.');
}, 60_000);
afterEach(reset);

const api = (routes: Record<string, Handler> = {}) =>
  mockApi({
    'GET /api/lists/l1': () => json(DETAIL),
    'GET /api/lists/l1/places': () => json(PLACES),
    'POST /api/lists/l1/seen': () => noContent(),
    ...routes,
  });
const main = () => within(screen.getByRole('main'));
const menu = async (item: string) => {
  await userEvent.click(await screen.findByRole('button', { name: 'Altre azioni per la lista' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: item }));
};
const sheet = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Invita' }));
  return screen.findByRole('dialog', { name: 'Invita in Noi due' });
};

describe('A shared list', () => {
  it('shows who is in it, the opinions and the states, and marks what is new for the whole visit', async () => {
    let seen = false;
    const fetchMock = api({
      'GET /api/lists/l1/places': () =>
        json({ ...PLACES, items: PLACES.items.map((p) => ({ ...p, isNew: p.isNew && !seen })) }),
      'POST /api/lists/l1/seen': () => {
        seen = true;
        return noContent();
      },
      'GET /api/lists/l1/places/r1': () => json(placeDetail()),
    });
    openAt('/liste/l1');
    expect(await screen.findByRole('link', { name: 'Osteria Nuova' })).toBeInTheDocument();
    expect(main().getByRole('button', { name: 'Persone e opinioni: Tu e Marta' })).toHaveTextContent('3 luoghi');
    expect(main().getByText('nuovo')).toBeInTheDocument();
    expect(main().getByText('Aggiunto da Marta')).toBeInTheDocument();
    expect(main().getByText('Nessuna opinione ancora')).toBeInTheDocument();
    expect(main().getByText('Il tuo voto: 5')).toBeInTheDocument();
    expect(main().getByText('Voto di Marta: 4')).toBeInTheDocument();
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/lists/l1/seen')).toHaveLength(1));

    await userEvent.click(main().getByRole('radio', { name: /Provati/ }));
    expect(main().queryByRole('link', { name: 'Osteria Nuova' })).not.toBeInTheDocument();
    expect(window.location.search).toBe('?stato=provati');
    await userEvent.click(main().getByRole('radio', { name: /Da provare/ }));
    expect(main().queryByRole('link', { name: 'Pizzeria Luna' })).not.toBeInTheDocument();
    await userEvent.click(main().getByRole('radio', { name: /Tutti/ }));

    // To a place and back: still marked, and the server was told only once.
    await userEvent.click(main().getByRole('link', { name: 'Osteria Nuova' }));
    await screen.findByRole('heading', { level: 1, name: 'Osteria Nuova' });
    await userEvent.click(main().getByRole('link', { name: 'Noi due' }));
    expect(await screen.findByText('nuovo')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/lists/l1/seen')).toHaveLength(1);

    // Out of the list and in again: not new any more.
    await userEvent.click(main().getByRole('link', { name: 'Liste condivise' }));
    await screen.findByRole('heading', { level: 1, name: 'Liste condivise' });
    window.history.back();
    await screen.findByRole('link', { name: 'Osteria Nuova' });
    await waitFor(() => expect(main().queryByText('nuovo')).not.toBeInTheDocument());
  });

  it('forgets what was new also when left from one of its places', async () => {
    let items = PLACES.items;
    const fetchMock = api({
      'GET /api/lists/l1/places': () => json({ ...PLACES, items }),
      'GET /api/lists/l1/places/r1': () => json(placeDetail()),
    });
    openAt('/liste/l1');
    await screen.findByText('nuovo');
    await userEvent.click(main().getByRole('link', { name: 'Osteria Nuova' }));
    await screen.findByRole('heading', { level: 1, name: 'Osteria Nuova' });
    items = items.map((p) => ({ ...p, isNew: p.id === 'r3' }));
    await userEvent.click(screen.getAllByRole('link', { name: 'Luoghi' })[0]!);
    await screen.findByRole('heading', { level: 1, name: 'I tuoi luoghi' });
    window.history.pushState({}, '', '/liste/l1');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await screen.findByRole('link', { name: 'Forno Spighe' });
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/lists/l1/seen')).toHaveLength(2));
    expect(main().getAllByText('nuovo')).toHaveLength(1);
  });

  it('says when the list is empty, and when a state has nothing', async () => {
    api({ 'GET /api/lists/l1/places': () => json({ items: [], counts: { tried: 0, toTry: 0 } }) });
    openAt('/liste/l1');
    expect(await screen.findByRole('heading', { name: 'La lista è vuota' })).toBeInTheDocument();
  });

  it('says when nothing has been tried yet', async () => {
    api({ 'GET /api/lists/l1/places': () => json({ items: [PLACES.items[0]], counts: { tried: 0, toTry: 1 } }) });
    openAt('/liste/l1?stato=provati');
    expect(await screen.findByText('Nessun luogo provato, per ora.')).toBeInTheDocument();
    await userEvent.click(main().getByRole('radio', { name: /Da provare/ }));
    expect(main().getByRole('link', { name: 'Osteria Nuova' })).toBeInTheDocument();
  });

  it('a list that is not mine any more is not available', async () => {
    api({
      'GET /api/lists/l1': () => apiError(404, 'not_found'),
      'GET /api/lists/l1/places': () => apiError(404, 'not_found'),
    });
    openAt('/liste/l1');
    expect(await screen.findByRole('heading', { name: 'Lista non disponibile' })).toBeInTheDocument();
    expect(main().getByRole('link', { name: 'Torna alle liste' })).toHaveAttribute('href', '/liste');
  });

  it('offers to try again when the list or its places do not load', async () => {
    let detail = false;
    let places = false;
    api({
      'GET /api/lists/l1': () => (detail ? json(DETAIL) : apiError(500, 'internal')),
      'GET /api/lists/l1/places': () => (places ? json(PLACES) : apiError(500, 'internal')),
    });
    openAt('/liste/l1');
    const error = () => screen.findByText('Non riesco a caricare la lista.', {}, { timeout: 8000 });
    let box = await error();
    detail = true;
    await userEvent.click(within(box.parentElement!).getByRole('button', { name: 'Riprova' }));
    await screen.findByRole('heading', { level: 1, name: 'Noi due' });
    box = await error();
    places = true;
    await userEvent.click(within(box.parentElement!).getByRole('button', { name: 'Riprova' }));
    expect(await screen.findByRole('link', { name: 'Forno Spighe' })).toBeInTheDocument();
  }, 20_000);

  it('only who created it can invite, rename and delete', async () => {
    api({ 'GET /api/lists/l1': () => json(AS_MEMBER) });
    openAt('/liste/l1');
    await screen.findByRole('link', { name: 'Osteria Nuova' });
    expect(main().queryByRole('button', { name: 'Invita' })).not.toBeInTheDocument();
    await userEvent.click(main().getByRole('button', { name: 'Altre azioni per la lista' }));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Persone e opinioni',
      'Esci dalla lista',
    ]);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Persone e opinioni' }));
    const dialog = await screen.findByRole('dialog', { name: 'Persone in Noi due' });
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Togli/ })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('switch', { name: 'Mostra le tue opinioni in Noi due' })).not.toBeChecked();
  });

  it('renames and deletes, after confirming', async () => {
    let name = 'Noi due';
    const fetchMock = api({
      'GET /api/lists/l1': () => json({ ...DETAIL, name }),
      'PATCH /api/lists/l1': () => {
        name = 'Noi tre';
        return json({ ...DETAIL, name });
      },
      'DELETE /api/lists/l1': () => noContent(),
    });
    openAt('/liste/l1');
    await menu('Rinomina');
    const dialog = await screen.findByRole('dialog', { name: 'Rinomina la lista' });
    const input = within(dialog).getByRole('textbox', { name: /Nome della lista/ });
    await userEvent.clear(input);
    await userEvent.type(input, 'Noi tre');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salva' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Noi tre' })).toBeInTheDocument();
    await waitFor(() => expect(main().getByRole('button', { name: 'Altre azioni per la lista' })).toHaveFocus());

    await menu('Elimina la lista');
    const confirm = await screen.findByRole('alertdialog', { name: 'Eliminare Noi tre?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Annulla' }));
    expect(calls(fetchMock, 'DELETE', '/api/lists/l1')).toHaveLength(0);
    await menu('Elimina la lista');
    await userEvent.click(await screen.findByRole('button', { name: 'Elimina' }));
    expect(await screen.findByText('Lista eliminata')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/liste');
    expect(screen.queryByText('Lista non disponibile')).not.toBeInTheDocument();
  });

  it.each([
    ['a member', AS_MEMBER, /I luoghi che hai aggiunto restano\./],
    ['the creator', DETAIL, /la lista passa a chi c'è da più tempo/],
    ['the only person', { ...DETAIL, members: [MARIO] }, /Sei l'unica persona/],
  ])('leaving as %s says what happens', async (_, detail, text) => {
    const fetchMock = api({
      'GET /api/lists/l1': () => json(detail),
      'POST /api/lists/l1/leave': () => noContent(),
    });
    openAt('/liste/l1');
    await menu('Esci dalla lista');
    const confirm = await screen.findByRole('alertdialog', { name: 'Uscire da Noi due?' });
    expect(confirm).toHaveTextContent(text);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Esci' }));
    expect(await screen.findByText('Hai lasciato Noi due')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/lists/l1/leave')).toHaveLength(1);
  });

  it('turns the opinions switch on and off, and puts it back when the server says no', async () => {
    let share = false;
    let fail = false;
    const fetchMock = api({
      'GET /api/lists/l1': () => json({ ...DETAIL, shareOpinions: share }),
      'PUT /api/lists/l1/sharing': () => {
        if (fail) return apiError(500, 'internal');
        share = !share;
        return noContent();
      },
    });
    openAt('/liste/l1');
    const dialog = await sheet();
    const toggle = within(dialog).getByRole('switch', { name: 'Mostra le tue opinioni in Noi due' });
    await userEvent.click(toggle);
    expect(await screen.findByText('Ora le tue opinioni si vedono in Noi due')).toBeInTheDocument();
    expect(toggle).toBeChecked();
    expect(bodyOf(calls(fetchMock, 'PUT', '/api/lists/l1/sharing')[0]![1])).toEqual({ shareOpinions: true });
    await userEvent.click(toggle);
    expect(await screen.findByText('Ora le tue opinioni sono nascoste in Noi due')).toBeInTheDocument();
    fail = true;
    await userEvent.click(toggle);
    await waitFor(() => expect(calls(fetchMock, 'PUT', '/api/lists/l1/sharing')).toHaveLength(3));
    await waitFor(() => expect(toggle).not.toBeChecked());
  });

  it('invites by username with the same answer for anybody, and cancels', async () => {
    let invites: { id: string; username: string; expiresAt: string }[] = [];
    let answer: 'sent' | 'already' | 'limit' = 'sent';
    const fetchMock = api({
      'GET /api/lists/l1': () => json({ ...DETAIL, invites }),
      'POST /api/lists/l1/invites': () => {
        if (answer === 'limit') return apiError(429, 'rate_limited');
        if (answer === 'already') return json({ status: 'already_member' });
        const invite = { id: 'i9', username: 'nessuno.qui', expiresAt: '2027-01-10T10:00:00.000Z' };
        invites = [invite];
        return json({ status: 'sent', invite });
      },
      'DELETE /api/lists/l1/invites/i9': () => {
        invites = [];
        return noContent();
      },
    });
    openAt('/liste/l1');
    const dialog = await sheet();
    const input = within(dialog).getByRole('textbox', { name: 'Nome utente' });
    const send = within(dialog).getByRole('button', { name: 'Invita' });
    await userEvent.type(input, 'a b');
    await userEvent.click(send);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(calls(fetchMock, 'POST', '/api/lists/l1/invites')).toHaveLength(0);

    await userEvent.clear(input);
    await userEvent.type(input, 'Nessuno.Qui');
    await userEvent.click(send);
    expect(await within(dialog).findByText('Invito inviato')).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'POST', '/api/lists/l1/invites')[0]![1])).toEqual({ username: 'nessuno.qui' });
    expect(input).toHaveValue('');
    const cancel = await within(dialog).findByRole('button', { name: "Annulla l'invito a nessuno.qui" });
    await userEvent.click(cancel);
    expect(await within(dialog).findByText('Invito annullato')).toBeInTheDocument();
    await waitFor(() => expect(cancel).not.toBeInTheDocument());

    answer = 'already';
    await userEvent.type(input, 'marta');
    await userEvent.click(send);
    expect(await within(dialog).findByText('marta è già nella lista')).toBeInTheDocument();
    answer = 'limit';
    await userEvent.type(input, 'altro');
    await userEvent.click(send);
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'));
  });

  it('makes the link only when asked, shares and copies it, and disables it', async () => {
    let expires: string | null = null;
    const shared = vi.fn(async () => {});
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'share', { value: shared, configurable: true });
    const fetchMock = api({
      'GET /api/lists/l1': () => json({ ...DETAIL, linkExpiresAt: expires }),
      'POST /api/lists/l1/link': () => {
        expires = '2027-01-06T10:00:00.000Z';
        return json({ token: 'tok-123', expiresAt: expires });
      },
      'DELETE /api/lists/l1/link': () => {
        expires = null;
        return noContent();
      },
    });
    openAt('/liste/l1');
    await user.click(await screen.findByRole('button', { name: 'Invita' }));
    const dialog = await screen.findByRole('dialog');
    expect(calls(fetchMock, 'POST', '/api/lists/l1/link')).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Crea il link' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Condividi il link' }));
    const url = `${window.location.origin}/liste/invito#tok-123`;
    expect(shared).toHaveBeenCalledWith(expect.objectContaining({ url }));
    shared.mockRejectedValueOnce(new DOMException('closed', 'AbortError'));
    await user.click(within(dialog).getByRole('button', { name: 'Condividi il link' }));
    await user.click(within(dialog).getByRole('button', { name: 'Copia il link' }));
    expect(await navigator.clipboard.readText()).toBe(url);
    expect(calls(fetchMock, 'POST', '/api/lists/l1/link')).toHaveLength(1);

    await user.click(within(dialog).getByRole('button', { name: 'Disattiva il link' }));
    expect(await screen.findByText('Link disattivato')).toBeInTheDocument();
    expect(await within(dialog).findByRole('button', { name: 'Crea il link' })).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/lists/l1/link')).toHaveLength(1);
    delete (navigator as { share?: unknown }).share;
  });

  it('reads the link already there, and says when it cannot', async () => {
    api({
      'GET /api/lists/l1': () => json({ ...DETAIL, linkExpiresAt: '2027-01-06T10:00:00.000Z' }),
      'POST /api/lists/l1/link': () => apiError(500, 'internal'),
    });
    openAt('/liste/l1');
    const dialog = await sheet();
    expect(await within(dialog).findByText('Non riesco a leggere il link.', {}, { timeout: 8000 })).toBeInTheDocument();
  }, 15_000);

  it('removes a person after confirming, without making a new link', async () => {
    let members = DETAIL.members;
    let expires: string | null = '2027-01-06T10:00:00.000Z';
    const fetchMock = api({
      'GET /api/lists/l1': () => json({ ...DETAIL, members, linkExpiresAt: expires }),
      'POST /api/lists/l1/link': () => json({ token: 'tok-123', expiresAt: expires }),
      'DELETE /api/lists/l1/members/u2': () => {
        members = [MARIO];
        expires = null;
        return noContent();
      },
    });
    openAt('/liste/l1');
    const dialog = await sheet();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Togli Marta' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Togliere Marta?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Togli' }));
    expect(await screen.findByText('Marta non è più nella lista')).toBeInTheDocument();
    expect(await within(dialog).findByRole('button', { name: 'Crea il link' })).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/lists/l1/link')).toHaveLength(1);
    await waitFor(() => expect(within(dialog).getByRole('heading', { name: 'Persone' })).toHaveFocus());
  });
});
