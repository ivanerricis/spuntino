import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initI18n } from '../../i18n';
import { apiError, bodyOf, calls, json, mockApi, noContent, openAt } from '../../test/harness';
import { DETAIL, MARTA, reset, SUMMARY } from '../../test/lists';

beforeAll(async () => {
  initI18n('it');
  // The lazy chunk, loaded once here: its first import would eat the time of the first test.
  await import('.');
}, 60_000);
afterEach(reset);

const INVITE = {
  id: 'i1',
  listName: 'Cene del giovedì',
  from: { userId: 'u3', name: 'Luca', avatar: MARTA.avatar },
  memberCount: 3,
  placeCount: 6,
  expiresAt: '2027-01-10T10:00:00.000Z',
};

describe('Shared lists', () => {
  it('starts empty and creates a list, with the opinions switch off unless turned on', async () => {
    const fetchMock = mockApi({
      'POST /api/lists': () => json(DETAIL, 201),
      'GET /api/lists/l1': () => json(DETAIL),
      'GET /api/lists/l1/places': () => json({ items: [], counts: { tried: 0, toTry: 0 } }),
      'POST /api/lists/l1/seen': () => noContent(),
    });
    openAt('/liste');
    expect(await screen.findByRole('heading', { name: 'Ancora nessuna lista' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Nuova lista' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nuova lista' });
    const share = within(dialog).getByRole('switch', { name: 'Mostra le tue opinioni in questa lista' });
    expect(share).not.toBeChecked();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Crea la lista' }));
    expect(await within(dialog).findByText('Scrivi il nome della lista.')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Nome della lista/ }), '  Noi   due ');
    await userEvent.click(within(dialog).getByRole('switch', { name: 'Mostra le tue opinioni in Noi due' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Crea la lista' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Noi due' })).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'POST', '/api/lists')[0]![1])).toEqual({ name: 'Noi due', shareOpinions: true });
  });

  it('shows the lists with what is new, and says when the limit is reached', async () => {
    mockApi({
      'GET /api/lists': () => json({ lists: [SUMMARY], invites: [] }),
      'POST /api/lists': () => apiError(409, 'list_limit'),
    });
    openAt('/liste');
    const main = await screen.findByRole('main');
    expect(await within(main).findByRole('link', { name: 'Noi due' })).toHaveAttribute('href', '/liste/l1');
    expect(within(main).getByText('1 nuovo')).toBeInTheDocument();
    expect(within(main).getByText('3 luoghi · 1 provato')).toBeInTheDocument();
    expect(within(main).getByText('Con: Mario, Marta')).toBeInTheDocument();
    expect(within(main).getByRole('link', { name: 'I tuoi luoghi' })).toHaveAttribute('href', '/');
    await userEvent.click(within(main).getByRole('button', { name: 'Nuova lista' }));
    await userEvent.type(screen.getByRole('textbox', { name: /Nome della lista/ }), 'Troppe');
    await userEvent.click(screen.getByRole('button', { name: 'Crea la lista' }));
    expect(await screen.findByText('Hai raggiunto il numero massimo di liste.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('accepts an invite after asking about the opinions', async () => {
    const fetchMock = mockApi({
      'GET /api/lists': () => json({ lists: [], invites: [INVITE] }),
      'POST /api/lists/invites/i1/accept': () => json({ listId: 'l1' }),
      'GET /api/lists/l1': () => json(DETAIL),
    });
    openAt('/liste');
    expect(await screen.findByText('Luca ti invita in')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: "Accetta l'invito in Cene del giovedì" }));
    let dialog = await screen.findByRole('dialog', { name: 'Entra in Cene del giovedì' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: "Accetta l'invito in Cene del giovedì" }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('switch')).not.toBeChecked();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Entra nella lista' }));
    expect(await screen.findByText('Sei in Cene del giovedì')).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'POST', '/api/lists/invites/i1/accept')[0]![1])).toEqual({ shareOpinions: false });
    expect(window.location.pathname).toBe('/liste/l1');
  });

  it('refuses an invite, and reports one that is gone', async () => {
    let invites = [INVITE];
    let gone = false;
    mockApi({
      'GET /api/lists': () => json({ lists: [], invites }),
      'POST /api/lists/invites/i1/refuse': () => {
        if (!gone) {
          gone = true;
          return apiError(404, 'not_found');
        }
        invites = [];
        return noContent();
      },
    });
    openAt('/liste');
    const refuse = () => screen.getByRole('button', { name: "Rifiuta l'invito in Cene del giovedì" });
    await screen.findByText('Luca ti invita in');
    await userEvent.click(refuse());
    expect(await screen.findByText('Non trovato: forse è stato eliminato.')).toBeInTheDocument();
    await userEvent.click(refuse());
    expect(await screen.findByText('Invito rifiutato')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
  });

  it('offers to try again when the lists do not load', async () => {
    let fail = true;
    mockApi({
      'GET /api/lists': () => (fail ? apiError(500, 'internal') : json({ lists: [SUMMARY], invites: [] })),
    });
    openAt('/liste');
    const alert = await screen.findByText('Non riesco a caricare le liste.', {}, { timeout: 8000 });
    fail = false;
    await userEvent.click(within(alert.parentElement!).getByRole('button', { name: 'Riprova' }));
    expect(await screen.findByRole('link', { name: 'Noi due' })).toBeInTheDocument();
  });
});
