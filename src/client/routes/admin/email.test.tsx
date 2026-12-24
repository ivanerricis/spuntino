import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AdminUserDto } from '@shared/admin';
import type { EmailSettingsDto } from '@shared/email';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../../i18n';
import { ADMIN, apiError, bodyOf, calls, json, mockApi, openAt, type Handler } from '../../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
});

const URL = '/api/admin/settings/email';
const SAVED: EmailSettingsDto = {
  enabled: true,
  configured: true,
  host: 'smtp.example.com',
  port: 587,
  security: 'starttls',
  username: 'spuntino',
  passwordSet: true,
  fromAddress: 'spuntino@example.com',
  fromName: 'Spuntino',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

function open(routes: Record<string, Handler> = {}, settings: EmailSettingsDto = SAVED) {
  const fetchMock = mockApi(
    {
      [`GET ${URL}`]: () => json(settings),
      [`PUT ${URL}`]: () => json(settings),
      ...routes,
    },
    ADMIN,
  );
  openAt('/impostazioni/amministrazione/email');
  return fetchMock;
}
const host = () => screen.getByRole('textbox', { name: 'Server' });
const port = () => screen.getByRole('textbox', { name: 'Porta' });
const save = () => userEvent.click(screen.getByRole('button', { name: 'Salva' }));
const lastSave = (fetchMock: ReturnType<typeof open>) =>
  bodyOf(calls(fetchMock, 'PUT', URL).at(-1)![1]) as Record<string, unknown>;

describe('Admin: email', () => {
  it('keeps, replaces or removes the saved password', async () => {
    const fetchMock = open();
    const password = await screen.findByLabelText('Password');
    expect(password).toHaveAttribute('placeholder', 'Salvata: lasciala vuota per non cambiarla');
    expect(password).toHaveValue('');

    await save();
    await waitFor(() => expect(calls(fetchMock, 'PUT', URL)).toHaveLength(1));
    expect(lastSave(fetchMock)).not.toHaveProperty('password');
    expect(lastSave(fetchMock)).toMatchObject({ host: 'smtp.example.com', port: 587, fromName: 'Spuntino' });

    await userEvent.type(password, 'segreta');
    await save();
    await waitFor(() => expect(calls(fetchMock, 'PUT', URL)).toHaveLength(2));
    expect(lastSave(fetchMock).password).toBe('segreta');
    await waitFor(() => expect(password).toHaveValue(''));

    await userEvent.click(screen.getByRole('button', { name: 'Rimuovi password' }));
    expect(password).toBeDisabled();
    await save();
    await waitFor(() => expect(calls(fetchMock, 'PUT', URL)).toHaveLength(3));
    expect(lastSave(fetchMock).password).toBeNull();
  });

  it('asks for the password again when the server changes', async () => {
    open({
      [`PUT ${URL}`]: () => apiError(400, 'validation', { password: 'admin.email.errors.password_again' }),
    });
    const password = await screen.findByLabelText('Password');
    expect(password).toHaveAttribute('placeholder', 'Salvata: lasciala vuota per non cambiarla');
    await userEvent.type(host(), '.other');
    expect(password).not.toHaveAttribute('placeholder');
    await save();
    expect(await screen.findByText('Hai cambiato server: scrivi di nuovo la password.')).toBeInTheDocument();
  });

  it('follows the usual port of the security mode, but keeps a custom one', async () => {
    open();
    await screen.findByRole('textbox', { name: 'Porta' });
    await userEvent.click(screen.getByRole('radio', { name: /^TLS/ }));
    expect(port()).toHaveValue('465');
    await userEvent.click(screen.getByRole('radio', { name: /^Nessuna/ }));
    expect(port()).toHaveValue('25');
    await userEvent.clear(port());
    await userEvent.type(port(), '2525');
    await userEvent.click(screen.getByRole('radio', { name: /^STARTTLS/ }));
    expect(port()).toHaveValue('2525');
  });

  it('validates before sending', async () => {
    const fetchMock = open(
      {},
      { ...SAVED, configured: false, host: null, fromAddress: null, passwordSet: false, enabled: false },
    );
    await screen.findByRole('textbox', { name: 'Server' });
    await userEvent.clear(port());
    await userEvent.type(port(), '70000');
    await save();
    expect(screen.getByText('Scrivi il nome del server.')).toBeInTheDocument();
    expect(screen.getByText('La porta va da 1 a 65535.')).toBeInTheDocument();
    expect(screen.getByText('Scrivi un indirizzo email valido.')).toBeInTheDocument();
    expect(calls(fetchMock, 'PUT', URL)).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Manda email di prova' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Rimuovi password' })).not.toBeInTheDocument();
  });

  it('sends a test to my address and shows why it failed', async () => {
    let fail = false;
    const fetchMock = open({
      [`POST ${URL}/test`]: () =>
        fail
          ? new Response(
              JSON.stringify({
                error: { code: 'email.send_failed', message: 'x', detail: '535 Authentication failed' },
              }),
              // With the version header: the answer is Spuntino's, not a proxy saying it is down.
              { status: 422, headers: { 'content-type': 'application/json', 'X-Spuntino-Version': '0.0.0-test' } },
            )
          : json({ ok: true }),
    });
    const to = await screen.findByRole('textbox', { name: 'Manda a' });
    expect(to).toHaveValue('mario@example.com');
    const button = screen.getByRole('button', { name: 'Manda email di prova' });
    await userEvent.click(button);
    expect(await screen.findByText(/Email di prova inviata a mario@example\.com/)).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'POST', `${URL}/test`)[0]![1])).toEqual({ to: 'mario@example.com' });

    fail = true;
    await userEvent.click(button);
    expect(await screen.findByText('535 Authentication failed')).toBeInTheDocument();
    expect(screen.getByText(/Invio non riuscito/)).toBeInTheDocument();

    // Unsaved changes would not be what gets tested.
    await userEvent.type(host(), 'x');
    expect(button).toBeDisabled();
  });

  it('says when the settings cannot be read', async () => {
    open({ [`GET ${URL}`]: () => apiError(409, 'email.not_configured') });
    expect(await screen.findByText("L'invio delle email non è configurato.")).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Server' })).not.toBeInTheDocument();
  });

  it('turns sending off, and shows the server verdict on fields or as a message', async () => {
    let answer: 'fields' | 'error' | 'ok' = 'fields';
    const fetchMock = open({
      [`PUT ${URL}`]: () =>
        answer === 'fields'
          ? apiError(400, 'validation', { host: 'admin.email.errors.host_invalid' })
          : answer === 'error'
            ? apiError(409, 'email.not_configured')
            : json({ ...SAVED, enabled: false, configured: false }),
    });
    await screen.findByRole('textbox', { name: 'Server' });
    await userEvent.click(screen.getByRole('switch', { name: /Invio email attivo/ }));
    // An empty sender name falls back to the default one.
    await userEvent.clear(screen.getByRole('textbox', { name: 'Nome mittente' }));

    await save();
    expect(await screen.findByText('Nome del server non valido.')).toBeInTheDocument();
    expect(lastSave(fetchMock)).toMatchObject({ enabled: false });
    expect(lastSave(fetchMock)).toMatchObject({ fromName: 'Spuntino' });

    answer = 'error';
    await save();
    expect(await screen.findByText("L'invio delle email non è configurato.")).toBeInTheDocument();

    answer = 'ok';
    await save();
    // Toasts of earlier tests may still be on screen: check what the save changed instead.
    await waitFor(() => expect(calls(fetchMock, 'PUT', URL)).toHaveLength(3));
    await waitFor(() => expect(screen.queryByText('Nome del server non valido.')).not.toBeInTheDocument());
    expect(screen.getByRole('switch', { name: /Invio email attivo/ })).not.toBeChecked();
  });

  it('maps limits without their own message, and an empty port', async () => {
    const fetchMock = open();
    await screen.findByRole('textbox', { name: 'Server' });
    await userEvent.clear(port());
    await userEvent.click(screen.getByRole('textbox', { name: 'Nome mittente' }));
    await userEvent.paste('x'.repeat(81));
    await save();
    expect(screen.getByText('La porta va da 1 a 65535.')).toBeInTheDocument();
    expect(screen.getByText('Al massimo 80 caratteri.')).toBeInTheDocument();
    expect(calls(fetchMock, 'PUT', URL)).toHaveLength(0);
  });

  it('a cancelled re-authentication keeps the form as it was', async () => {
    const fetchMock = open({ [`PUT ${URL}`]: () => apiError(403, 'auth.reauth_required') });
    await screen.findByRole('textbox', { name: 'Server' });
    await save();
    const reauth = await screen.findByRole('dialog', { name: 'Conferma che sei tu' });
    await userEvent.click(within(reauth).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(fetchMock, 'PUT', URL)).toHaveLength(1);
    expect(host()).toHaveValue('smtp.example.com');
  });

  it('checks the test address here and on the server', async () => {
    const fetchMock = open({
      [`POST ${URL}/test`]: () => apiError(400, 'validation', { to: 'auth.errors.email_format' }),
    });
    const to = await screen.findByRole('textbox', { name: 'Manda a' });
    await userEvent.clear(to);
    await userEvent.type(to, 'non-una-email');
    await userEvent.click(screen.getByRole('button', { name: 'Manda email di prova' }));
    expect(await screen.findByText('Scrivi un indirizzo email valido.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', `${URL}/test`)).toHaveLength(0);

    await userEvent.clear(to);
    await userEvent.type(to, 'anna@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Manda email di prova' }));
    await waitFor(() => expect(calls(fetchMock, 'POST', `${URL}/test`)).toHaveLength(1));
    expect(await screen.findByText('Scrivi un indirizzo email valido.')).toBeInTheDocument();
    expect(to).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('Admin: users and email', () => {
  const user: AdminUserDto = {
    id: '01900000-0000-7000-8000-000000000001',
    username: 'giulia',
    role: 'user',
    status: 'active',
    displayName: null,
    has2fa: true,
    email: 'giulia@example.com',
    emailVerified: false,
    mustChangePassword: false,
    temporaryPasswordExpired: false,
    lastLoginAt: null,
    createdAt: SAVED.updatedAt!,
    purgeAfter: null,
    storageUsedBytes: 0,
    storageLimitMb: null,
    places: 0,
    isSelf: false,
  };

  it('creates a user with an optional email', async () => {
    let taken = true;
    const fetchMock = mockApi(
      {
        'GET /api/admin/users': () => json({ items: [] }),
        'POST /api/admin/users': () =>
          taken ? apiError(409, 'auth.email_taken') : json({ user, temporaryPassword: 'abcde-fghij' }, 201),
      },
      ADMIN,
    );
    openAt('/impostazioni/amministrazione/utenti');
    await userEvent.click(await screen.findByRole('button', { name: 'Nuovo utente' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Nome utente' }), 'giulia');
    await userEvent.type(screen.getByRole('textbox', { name: 'Email (facoltativa)' }), 'Giulia@Example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Crea utente' }));
    expect(await screen.findByText('Email già usata da un altro account.')).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'POST', '/api/admin/users')[0]![1])).toEqual({
      username: 'giulia',
      role: 'user',
      email: 'giulia@example.com',
    });

    taken = false;
    await userEvent.clear(screen.getByRole('textbox', { name: 'Email (facoltativa)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Crea utente' }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/admin/users')).toHaveLength(2));
    expect(bodyOf(calls(fetchMock, 'POST', '/api/admin/users')[1]![1])).toEqual({ username: 'giulia', role: 'user' });
  });

  it('shows email and state in the user detail', async () => {
    mockApi({ [`GET /api/admin/users/${user.id}`]: () => json(user) }, ADMIN);
    openAt(`/impostazioni/amministrazione/utenti/${user.id}`);
    expect(await screen.findByText(/Email: giulia@example\.com/)).toHaveTextContent('Non confermata');
  });
});
