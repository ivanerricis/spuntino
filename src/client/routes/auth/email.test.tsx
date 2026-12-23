import { focusManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me } from '@shared/auth';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n, { initI18n } from '../../i18n';
import { ME, apiError, bodyOf, calls, json, mockApi, noContent, openAt } from '../../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  focusManager.setFocused(undefined);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

const TOKEN = 'a'.repeat(43);
const signedOutMe = { 'GET /api/auth/me': () => apiError(401, 'auth.unauthenticated') };
const NO_EMAIL: Me = { ...ME, step: 'add_email', email: null, emailVerified: false };
const PENDING: Me = { ...NO_EMAIL, step: 'done', pendingEmail: 'mario@nuova.it' };

describe('Login', () => {
  it('takes a username or an email, and offers the reset link only when email works', async () => {
    const fetchMock = mockApi({
      ...signedOutMe,
      'GET /api/auth/config': () => json({ passwordResetByEmail: true }),
      'POST /api/auth/login': () => apiError(401, 'auth.invalid_credentials'),
    });
    openAt('/');
    expect(await screen.findByRole('link', { name: 'Password dimenticata?' })).toHaveAttribute(
      'href',
      '/password-dimenticata',
    );
    const field = screen.getByLabelText('Nome utente o email');
    expect(field).toHaveAttribute('type', 'text');
    expect(field).toHaveAttribute('autocomplete', 'username');
    await userEvent.type(field, 'mario@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'una password');
    await userEvent.click(screen.getByRole('button', { name: 'Accedi' }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/auth/login')).toHaveLength(1));
    expect(bodyOf(calls(fetchMock, 'POST', '/api/auth/login')[0]![1])).toEqual({
      identifier: 'mario@example.com',
      password: 'una password',
    });
  });

  it('without email sending keeps "ask the administrator"', async () => {
    mockApi({ ...signedOutMe, 'GET /api/auth/config': () => json({ passwordResetByEmail: false }) });
    openAt('/');
    expect(await screen.findByText(/Chiedi all'amministratore/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Password dimenticata?' })).not.toBeInTheDocument();
  });
});

describe('Forgot password', () => {
  it('always answers with the same message', async () => {
    const fetchMock = mockApi({ ...signedOutMe, 'POST /api/auth/forgot-password': () => json({ ok: true }) });
    openAt('/password-dimenticata');
    await userEvent.click(await screen.findByRole('button', { name: 'Mandami il link' }));
    expect(screen.getByText('Campo obbligatorio.')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: 'Nome utente o email' }), 'chiunque');
    await userEvent.click(screen.getByRole('button', { name: 'Mandami il link' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Se esiste un account con questi dati');
    expect(bodyOf(calls(fetchMock, 'POST', '/api/auth/forgot-password')[0]![1])).toEqual({ identifier: 'chiunque' });
    expect(screen.getByRole('link', { name: "Torna all'accesso" })).toHaveAttribute('href', '/');
  });

  it('is also reachable while signed in', async () => {
    mockApi({});
    openAt('/password-dimenticata');
    expect(await screen.findByRole('heading', { name: 'Password dimenticata?' })).toBeInTheDocument();
  });
});

describe('Reset password', () => {
  const fill = async (password: string, repeat: string) => {
    await userEvent.type(await screen.findByLabelText('Nuova password'), password);
    await userEvent.type(screen.getByLabelText('Ripeti la nuova password'), repeat);
    await userEvent.click(screen.getByRole('button', { name: 'Salva la password' }));
  };

  it('takes the token from the hash, clears it, checks the fields and goes to sign in', async () => {
    const fetchMock = mockApi({ ...signedOutMe, 'POST /api/auth/reset-password': () => json({ ok: true }) });
    openAt(`/reimposta-password#token=${TOKEN}`);
    await screen.findByLabelText('Nuova password');
    await waitFor(() => expect(window.location.hash).toBe(''));
    expect(screen.queryByText('non contenere il tuo nome utente')).not.toBeInTheDocument();

    await fill('corta', 'corta');
    expect(screen.getByText('Non rispetta ancora tutti i requisiti.')).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Nuova password'));
    await userEvent.clear(screen.getByLabelText('Ripeti la nuova password'));
    await fill('una frase lunga e nuova', 'una frase lunga e diversa');
    expect(screen.getByText('Le due password non sono uguali.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/auth/reset-password')).toHaveLength(0);

    await userEvent.clear(screen.getByLabelText('Ripeti la nuova password'));
    await userEvent.type(screen.getByLabelText('Ripeti la nuova password'), 'una frase lunga e nuova');
    await userEvent.click(screen.getByRole('button', { name: 'Salva la password' }));
    expect(await screen.findByText('Password cambiata. Ora accedi.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Bentornato!' })).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'POST', '/api/auth/reset-password')[0]![1])).toEqual({
      token: TOKEN,
      newPassword: 'una frase lunga e nuova',
    });
  });

  it('shows the server verdict on the password', async () => {
    mockApi({
      ...signedOutMe,
      'POST /api/auth/reset-password': () => apiError(400, 'validation', { newPassword: 'auth.errors.password_pwned' }),
    });
    openAt(`/reimposta-password#token=${TOKEN}`);
    await fill('una frase lunga e nuova', 'una frase lunga e nuova');
    expect(await screen.findByText('Già comparsa in violazioni di dati: cambiala.')).toBeInTheDocument();
  });

  it('an expired link offers a new one', async () => {
    mockApi({ ...signedOutMe, 'POST /api/auth/reset-password': () => apiError(400, 'auth.token_expired') });
    openAt(`/reimposta-password#token=${TOKEN}`);
    await fill('una frase lunga e nuova', 'una frase lunga e nuova');
    expect(await screen.findByRole('link', { name: 'Chiedi un nuovo link' })).toHaveAttribute(
      'href',
      '/password-dimenticata',
    );
  });

  it('a link without a token is invalid at once', async () => {
    mockApi(signedOutMe);
    openAt('/reimposta-password');
    expect(await screen.findByRole('heading', { name: 'Link non più valido' })).toBeInTheDocument();
  });
});

describe('Verify email', () => {
  const open = (response: () => Response) => {
    const fetchMock = mockApi({ 'POST /api/auth/verify-email': response });
    openAt(`/conferma-email#token=${TOKEN}`);
    return fetchMock;
  };

  it('confirms once on load and updates the signed-in user', async () => {
    const fetchMock = open(() => json({ ok: true, me: ME }));
    expect(await screen.findByRole('heading', { name: 'Email confermata' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Vai a Spuntino' })).toHaveAttribute('href', '/');
    expect(calls(fetchMock, 'POST', '/api/auth/verify-email')).toHaveLength(1);
    expect(bodyOf(calls(fetchMock, 'POST', '/api/auth/verify-email')[0]![1])).toEqual({ token: TOKEN });
  });

  it.each([
    ['auth.token_invalid', 'Link non valido'],
    ['auth.token_expired', 'Link scaduto'],
    ['auth.email_taken', 'Email già in uso'],
  ])('%s', async (code, heading) => {
    open(() => apiError(400, code));
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
  });

  it('another failure can be retried', async () => {
    let fail = true;
    open(() => (fail ? apiError(500, 'internal') : json({ ok: true })));
    await screen.findByRole('button', { name: 'Riprova' });
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Riprova' }));
    expect(await screen.findByRole('heading', { name: 'Email confermata' })).toBeInTheDocument();
  });
});

describe('add_email step', () => {
  const emailBox = () => screen.getByRole('textbox', { name: 'Email' });

  it('cannot be skipped: only the form and sign out', async () => {
    let out = false;
    mockApi(
      {
        'POST /api/auth/logout': () => {
          out = true;
          return noContent();
        },
      },
      NO_EMAIL,
    );
    openAt('/profilo');
    expect(await screen.findByRole('heading', { name: 'Aggiungi la tua email' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(emailBox()).toHaveAttribute('type', 'email');
    expect(emailBox()).toHaveAttribute('autocomplete', 'email');
    await userEvent.type(emailBox(), 'non-un-indirizzo');
    await userEvent.click(screen.getByRole('button', { name: 'Aggiungi email' }));
    expect(screen.getByText('Scrivi un indirizzo email valido.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Esci' }));
    await waitFor(() => expect(out).toBe(true));
  });

  it('after "sent": resend with a cooldown, fix the address, then continue with a banner', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const sent = () => json({ outcome: 'sent', me: PENDING });
    const fetchMock = mockApi({ 'POST /api/auth/email': sent, 'POST /api/auth/email/resend': sent }, NO_EMAIL);
    openAt('/');
    await user.type(await screen.findByRole('textbox', { name: 'Email' }), 'Mario@Sbagliata.it');
    await user.click(screen.getByRole('button', { name: 'Aggiungi email' }));
    expect(await screen.findByText(/link a mario@sbagliata\.it\. Aprilo/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Rimanda il link \(tra/ })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Ho sbagliato indirizzo' }));
    expect(emailBox()).toHaveValue('mario@sbagliata.it');
    await user.clear(emailBox());
    await user.type(emailBox(), 'mario@nuova.it');
    await user.click(screen.getByRole('button', { name: 'Aggiungi email' }));
    expect(await screen.findByText(/link a mario@nuova\.it\. Aprilo/)).toBeInTheDocument();

    for (let i = 0; i < 61; i++) await act(() => vi.advanceTimersByTimeAsync(1000));
    await user.click(screen.getByRole('button', { name: 'Rimanda il link' }));
    expect(await screen.findByText('Link rimandato.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/auth/email/resend')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Continua' }));
    const banner = await screen.findByRole('region', { name: 'Email' });
    expect(banner).toHaveTextContent('Conferma la tua email: ti abbiamo mandato un link a mario@nuova.it.');
    await user.click(within(banner).getByRole('button', { name: "Chiudi l'avviso sull'email" }));
    expect(screen.queryByRole('region', { name: 'Email' })).not.toBeInTheDocument();
  });

  const SAVED: Me = { ...ME, email: 'mario@vecchia.it', emailVerified: false, emailEnabled: true };

  it('a saved address never confirmed gets a banner to the profile', async () => {
    mockApi({}, SAVED);
    openAt('/');
    const banner = await screen.findByRole('region', { name: 'Email' });
    expect(banner).toHaveTextContent('mario@vecchia.it non è confermata');
    expect(within(banner).getByRole('link', { name: 'Confermala dal profilo' })).toHaveAttribute('href', '/profilo');
  });

  it('no such banner while the server cannot send email', async () => {
    mockApi({}, { ...SAVED, emailEnabled: false });
    openAt('/');
    expect((await screen.findAllByRole('navigation')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('region', { name: 'Email' })).not.toBeInTheDocument();
  });

  it('follows the server to the next step when the address can no longer be changed here', async () => {
    let posts = 0;
    let moved = false;
    const next: Me = { ...PENDING, step: 'setup_2fa', twoFactorEnabled: false };
    mockApi({
      'GET /api/auth/me': () => json(moved ? next : NO_EMAIL),
      'POST /api/auth/email': () => {
        posts += 1;
        if (posts === 1) return json({ outcome: 'sent', me: next });
        moved = true;
        return apiError(403, 'auth.step_required');
      },
    });
    openAt('/');
    await userEvent.type(await screen.findByRole('textbox', { name: 'Email' }), 'mario@nuova.it');
    await userEvent.click(screen.getByRole('button', { name: 'Aggiungi email' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Ho sbagliato indirizzo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Aggiungi email' }));
    expect(await screen.findByRole('heading', { name: 'Attiva la verifica in due passaggi' })).toBeInTheDocument();
  });

  it('correcting the address asks for the password, then keeps the new one', async () => {
    let posts = 0;
    let me: Me = { ...NO_EMAIL, twoFactorEnabled: false };
    const fixed: Me = { ...PENDING, pendingEmail: 'mario@giusta.it' };
    mockApi({
      'GET /api/auth/me': () => json(me),
      'POST /api/auth/email': () => {
        posts += 1;
        if (posts === 1) return json({ outcome: 'sent', me: PENDING });
        if (posts === 2) return apiError(403, 'auth.reauth_required');
        me = fixed;
        return json({ outcome: 'sent', me: fixed });
      },
      // The account is already past the first access for the server.
      'POST /api/auth/reauth': () => json({ ...PENDING, twoFactorEnabled: false }),
    });
    openAt('/');
    await userEvent.type(await screen.findByRole('textbox', { name: 'Email' }), 'mario@nuova.it');
    await userEvent.click(screen.getByRole('button', { name: 'Aggiungi email' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Ho sbagliato indirizzo' }));
    await userEvent.clear(emailBox());
    await userEvent.type(emailBox(), 'mario@giusta.it');
    await userEvent.click(screen.getByRole('button', { name: 'Aggiungi email' }));
    const reauth = await screen.findByRole('dialog', { name: 'Conferma che sei tu' });
    await userEvent.type(within(reauth).getByLabelText('Password'), 'la mia password');
    await userEvent.click(within(reauth).getByRole('button', { name: 'Conferma' }));
    const banner = await screen.findByRole('region', { name: 'Email' });
    await waitFor(() => expect(banner).toHaveTextContent('mario@giusta.it'));
    expect(posts).toBe(3);
  });

  it('"saved" (no SMTP) goes straight in', async () => {
    const fetchMock = mockApi(
      {
        'POST /api/auth/email': () =>
          json({ outcome: 'saved', me: { ...ME, emailVerified: false, emailEnabled: false } }),
      },
      NO_EMAIL,
    );
    openAt('/');
    await userEvent.type(await screen.findByRole('textbox', { name: 'Email' }), 'mario@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Aggiungi email' }));
    expect(await screen.findByRole('heading', { name: 'I tuoi luoghi' })).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'POST', '/api/auth/email')[0]![1])).toEqual({ email: 'mario@example.com' });
  });

  it('an address already used is shown on the field', async () => {
    mockApi({ 'POST /api/auth/email': () => apiError(409, 'auth.email_taken') }, NO_EMAIL);
    openAt('/');
    await userEvent.type(await screen.findByRole('textbox', { name: 'Email' }), 'anna@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Aggiungi email' }));
    expect(await screen.findByText('Email già usata da un altro account.')).toBeInTheDocument();
    expect(emailBox()).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('Profile: email', () => {
  it('shows the state of the address and of the pending one, and sends the link again', async () => {
    const me: Me = { ...ME, pendingEmail: 'mario@nuova.it' };
    const fetchMock = mockApi({ 'POST /api/auth/email/resend': () => json({ outcome: 'sent', me }) }, me);
    openAt('/profilo');
    expect(await screen.findByText('Confermata')).toBeInTheDocument();
    expect(screen.getByText('mario@example.com')).toBeInTheDocument();
    expect(screen.getByText('Da confermare')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Rimanda il link' }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/auth/email/resend')).toHaveLength(1));
    expect(await screen.findByRole('button', { name: /Rimanda il link \(tra/ })).toBeDisabled();
  });

  it('a saved address never confirmed can get its link, and is listed once', async () => {
    const me: Me = { ...ME, emailVerified: false };
    const after: Me = { ...me, pendingEmail: me.email };
    mockApi({ 'POST /api/auth/email/resend': () => json({ outcome: 'sent', me: after }) }, me);
    openAt('/profilo');
    await userEvent.click(await screen.findByRole('button', { name: 'Rimanda il link' }));
    expect(await screen.findByText('Da confermare')).toBeInTheDocument();
    expect(screen.queryByText('Non confermata')).not.toBeInTheDocument();
  });

  it('changing it asks for the password again', async () => {
    let elevated = false;
    const me: Me = { ...ME, emailVerified: false, emailEnabled: false, twoFactorEnabled: false };
    const fetchMock = mockApi(
      {
        'POST /api/auth/email': () =>
          elevated
            ? json({ outcome: 'saved', me: { ...me, email: 'mario@altra.it' } })
            : apiError(403, 'auth.reauth_required'),
        'POST /api/auth/reauth': () => {
          elevated = true;
          return json(me);
        },
      },
      me,
    );
    openAt('/profilo');
    expect(await screen.findByText('Non confermata')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cambia email' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cambia email' });
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Email' }), 'mario@altra.it');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salva' }));
    const reauth = await screen.findByRole('dialog', { name: 'Conferma che sei tu' });
    await userEvent.type(within(reauth).getByLabelText('Password'), 'la mia password');
    await userEvent.click(within(reauth).getByRole('button', { name: 'Conferma' }));
    expect(await screen.findByText('mario@altra.it')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/auth/email')).toHaveLength(2);
  });

  it('without an address offers to add one; the dialog can be closed without saving', async () => {
    const me: Me = { ...ME, email: null, emailVerified: false };
    const fetchMock = mockApi(
      { 'POST /api/auth/email': () => json({ outcome: 'sent', me: { ...me, pendingEmail: 'mario@nuova.it' } }) },
      me,
    );
    openAt('/profilo');
    expect(await screen.findByText('Nessuna email.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rimanda il link' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Aggiungi email' }));
    let dialog = await screen.findByRole('dialog', { name: 'Aggiungi email' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(fetchMock, 'POST', '/api/auth/email')).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Aggiungi email' }));
    dialog = await screen.findByRole('dialog', { name: 'Aggiungi email' });
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Email' }), 'mario@nuova.it');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salva' }));
    expect(
      await screen.findByText('Ti abbiamo mandato un link a mario@nuova.it. Aprilo per confermare.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Da confermare')).toBeInTheDocument();
  });

  it('a refused resend says why and starts no cooldown', async () => {
    const me: Me = { ...ME, pendingEmail: 'mario@nuova.it' };
    mockApi({ 'POST /api/auth/email/resend': () => apiError(429, 'auth.too_many_attempts') }, me);
    openAt('/profilo');
    await userEvent.click(await screen.findByRole('button', { name: 'Rimanda il link' }));
    expect(await screen.findByText('Troppi tentativi. Riprova tra qualche minuto.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rimanda il link' })).toBeEnabled();
  });
});

describe('Welcome step', () => {
  // The step changes on the server; coming back to the tab makes the app ask again.
  const flow = (start: Me['step']) => {
    const state: { step: Me['step'] | null } = { step: start };
    vi.useFakeTimers({ toFake: ['Date'] });
    mockApi({
      'GET /api/auth/me': () =>
        state.step ? json({ ...ME, step: state.step }) : apiError(401, 'auth.unauthenticated'),
    });
    openAt('/');
    return async (step: Me['step'] | null) => {
      state.step = step;
      // Past the freshness of the data, then back to the tab.
      vi.setSystemTime(Date.now() + 3_600_000);
      act(() => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
    };
  };
  const setup = () => screen.findByRole('heading', { name: 'Attiva la verifica in due passaggi' });

  it('is offered at the end of a first access, also after someone else signed out here', async () => {
    const go = flow('done');
    await screen.findByRole('heading', { name: 'I tuoi luoghi' });
    await go(null);
    await screen.findByRole('button', { name: 'Accedi' });
    await go('setup_2fa');
    await setup();
    await go('done');
    expect(await screen.findByRole('heading', { name: i18n.t('welcome.title') })).toBeInTheDocument();
  });

  it('is not offered to someone already in who changes phone', async () => {
    const go = flow('done');
    await screen.findByRole('heading', { name: 'I tuoi luoghi' });
    await go('setup_2fa');
    await setup();
    await go('done');
    expect(await screen.findByRole('heading', { name: 'I tuoi luoghi' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: i18n.t('welcome.title') })).not.toBeInTheDocument();
  });
});
