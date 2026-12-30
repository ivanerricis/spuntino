import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initI18n } from '../../i18n';
import { apiError, bodyOf, calls, json, ME, mockApi, openAt } from '../../test/harness';
import { DETAIL, MARTA, reset } from '../../test/lists';

beforeAll(async () => {
  initI18n('it');
  // The lazy chunk, loaded once here: its first import would eat the time of the first test.
  await import('.');
}, 60_000);
afterEach(reset);

const PREVIEW = {
  name: 'Noi due',
  from: { userId: 'u2', name: 'Marta', avatar: MARTA.avatar },
  memberCount: 1,
  placeCount: 14,
  listId: null,
};

describe('The invite link', () => {
  it('shows the list and joins it with the switch, sending the token only in bodies', async () => {
    const fetchMock = mockApi({
      'POST /api/lists/link/preview': () => json(PREVIEW),
      'POST /api/lists/link/join': () => json({ listId: 'l1' }),
      'GET /api/lists/l1': () => json(DETAIL),
    });
    openAt('/liste/invito#tok-123');
    expect(await screen.findByText('14 luoghi · 1 persona')).toBeInTheDocument();
    const share = screen.getByRole('switch', { name: 'Mostra le tue opinioni in Noi due' });
    expect(share).not.toBeChecked();
    await userEvent.click(share);
    await userEvent.click(screen.getByRole('button', { name: 'Entra nella lista' }));
    expect(await screen.findByText('Sei in Noi due')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/liste/l1');
    expect(window.location.hash).toBe('');
    expect(bodyOf(calls(fetchMock, 'POST', '/api/lists/link/join')[0]![1])).toEqual({
      token: 'tok-123',
      shareOpinions: true,
    });
    for (const [url] of fetchMock.mock.calls) expect(url).not.toContain('tok-123');
  });

  it('asks to sign in first and comes back to the invite', async () => {
    let signedIn = false;
    mockApi({
      'GET /api/auth/me': () => (signedIn ? json(ME) : apiError(401, 'auth.unauthenticated')),
      'POST /api/auth/login': () => {
        signedIn = true;
        return json({ me: ME });
      },
      'POST /api/lists/link/preview': () => json(PREVIEW),
    });
    openAt('/liste/invito#tok-123');
    await userEvent.type(await screen.findByLabelText('Nome utente o email'), 'mario');
    await userEvent.type(screen.getByLabelText('Password'), 'una-password-lunga');
    await userEvent.click(screen.getByRole('button', { name: 'Accedi' }));
    expect(await screen.findByRole('button', { name: 'Entra nella lista' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#tok-123');
  });

  it('who is already in opens the list', async () => {
    mockApi({ 'POST /api/lists/link/preview': () => json({ ...PREVIEW, listId: 'l1' }) });
    openAt('/liste/invito#tok-123');
    expect(await screen.findByText('Sei già in Noi due.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Apri la lista' })).toHaveAttribute('href', '/liste/l1');
  });

  it.each(['/liste/invito', '/liste/invito#scaduto'])('says when the link is no good: %s', async (path) => {
    mockApi({ 'POST /api/lists/link/preview': () => apiError(404, 'list_link_invalid') });
    openAt(path);
    expect(await screen.findByRole('heading', { name: 'Link non valido' })).toBeInTheDocument();
  });

  it('says so when the link stops working while joining, and reports other errors', async () => {
    let n = 0;
    mockApi({
      'POST /api/lists/link/preview': () => json(PREVIEW),
      'POST /api/lists/link/join': () => (++n === 1 ? apiError(409, 'list_full') : apiError(404, 'list_link_invalid')),
    });
    openAt('/liste/invito#tok-123');
    const join = await screen.findByRole('button', { name: 'Entra nella lista' });
    await userEvent.click(join);
    await waitFor(() => expect(join).toBeEnabled());
    await userEvent.click(join);
    expect(await screen.findByRole('alert')).toHaveTextContent(/non funziona|non è più valido|scaduto/);
  });

  it.each([
    [500, 'internal', "Non riesco a leggere l'invito."],
    [429, 'rate_limited', /Troppi/],
  ])('offers to try again after a %s', async (status, code, text) => {
    let fail = true;
    mockApi({ 'POST /api/lists/link/preview': () => (fail ? apiError(status, code) : json(PREVIEW)) });
    openAt('/liste/invito#tok-123');
    expect(await screen.findByText(text)).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Riprova' }));
    expect(await screen.findByRole('button', { name: 'Entra nella lista' })).toBeInTheDocument();
  });
});
