import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me, SessionInfo } from '@shared/auth';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../app';
import i18n, { initI18n } from '../i18n';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (status: number, code: string) => json({ error: { code, message: 'x', requestId: 'r' } }, status);
const ME: Me = {
  id: 'u1',
  username: 'mario',
  role: 'user',
  twoFactorEnabled: true,
  show2faReminder: false,
  elevatedUntil: null,
  locale: 'it',
  step: 'done',
  displayName: null,
  avatar: { kind: 'initials', illustration: null, photoUrl: null },
  email: 'mario@example.com',
  emailVerified: true,
  pendingEmail: null,
  emailEnabled: true,
};
const now = new Date().toISOString();
const SESSIONS: SessionInfo[] = [
  {
    id: 's1',
    current: true,
    createdAt: now,
    lastSeenAt: now,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0',
    ipPrefix: '10.0.0.0/24',
  },
  {
    id: 's2',
    current: false,
    createdAt: now,
    lastSeenAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
    userAgent: 'Mozilla/5.0 (Linux; Android 15) Mobile Firefox/140.0',
    ipPrefix: null,
  },
];

type Handler = (init?: RequestInit) => Response;
function mockApi(routes: Record<string, Handler>) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const handler = routes[`${init?.method ?? 'GET'} ${url}`];
    return handler ? handler(init) : err(404, 'not_found');
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function openCodes(left: number) {
  return openSecurity({ 'GET /api/auth/me': () => json({ ...ME, recoveryCodesLeft: left }) });
}

describe('recovery codes left', () => {
  it('shows how many there are, next to the button for new ones', async () => {
    openCodes(7);
    expect(await screen.findByText('Codici di recupero rimasti: 7 di 10')).toBeVisible();
    expect(screen.queryByText(/pochi codici o nessuno/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Nuovi codici di recupero' })).toBeVisible();
  });

  it('warns when three or fewer are left', async () => {
    openCodes(3);
    expect(await screen.findByText('Codici di recupero rimasti: 3 di 10')).toBeVisible();
    expect(screen.getByText(/pochi codici o nessuno/)).toBeVisible();
  });

  it('counts again after new codes', async () => {
    let left = 1;
    openSecurity({
      'GET /api/auth/me': () => json({ ...ME, recoveryCodesLeft: left }),
      'POST /api/auth/2fa/recovery-codes': () => {
        left = 10;
        return json({ recoveryCodes: ['AAAAA-BBBBB'] });
      },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Nuovi codici di recupero' }));
    await user.click(await screen.findByRole('button', { name: 'Crea nuovi codici' }));
    expect(await screen.findByText('AAAAA-BBBBB')).toBeVisible();
    await user.click(screen.getByRole('switch'));
    await user.click(screen.getByRole('button', { name: 'Fatto' }));
    expect(await screen.findByText('Codici di recupero rimasti: 10 di 10')).toBeVisible();
  });
});

function openSecurity(routes: Record<string, Handler> = {}, section = '2fa') {
  const fetchMock = mockApi({
    'GET /api/auth/me': () => json(ME),
    'GET /api/auth/sessions': () => json({ sessions: SESSIONS }),
    ...routes,
  });
  window.history.pushState({}, '', `/impostazioni/sicurezza/${section}`);
  render(<App />);
  return fetchMock;
}

describe('Security page', () => {
  it('opens on 2FA and switches section from the side menu', async () => {
    openSecurity({}, '');
    expect(await screen.findByRole('link', { name: '2FA' })).toHaveAttribute('aria-current', 'page');
    await userEvent.click(screen.getByRole('link', { name: 'Dispositivi' }));
    expect(await screen.findByText('Questo dispositivo')).toBeInTheDocument();
    expect(screen.queryByLabelText('Password attuale')).not.toBeInTheDocument();
  });

  it('lists the devices, marks this one and closes another', async () => {
    const fetchMock = openSecurity(
      { 'DELETE /api/auth/sessions/s2': () => new Response(null, { status: 204 }) },
      'dispositivi',
    );
    expect(await screen.findByText('Questo dispositivo')).toBeInTheDocument();
    expect(screen.getByText('Chrome · Windows')).toBeInTheDocument();
    expect(screen.getByText('Firefox · Android')).toBeInTheDocument();
    expect(screen.getByText(/3 ore fa/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Chiudi la sessione di Firefox · Android' }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Chiudi sessione' }),
    );
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u, i]) => u === '/api/auth/sessions/s2' && i?.method === 'DELETE')).toBe(true),
    );
    expect(await screen.findByText('Sessione chiusa.')).toBeInTheDocument();
  });

  it('asks for the password (and code) again, then shows the new recovery codes', async () => {
    let elevated = false;
    const codes = Array.from({ length: 10 }, (_, i) => `ABCDE-FGH${i}J`);
    const fetchMock = openSecurity({
      'POST /api/auth/2fa/recovery-codes': () =>
        elevated ? json({ recoveryCodes: codes }) : err(403, 'auth.reauth_required'),
      'POST /api/auth/reauth': () => {
        elevated = true;
        return json({ ...ME, elevatedUntil: new Date(Date.now() + 600_000).toISOString() });
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Nuovi codici di recupero' }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Crea nuovi codici' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Conferma che sei tu' });
    await userEvent.type(within(dialog).getByLabelText('Password'), 'la mia password lunga');
    await userEvent.type(within(dialog).getByLabelText('Codice a 6 cifre'), '123456'); // submits by itself
    expect(await screen.findByText('ABCDE-FGH0J')).toBeInTheDocument();
    const reauth = fetchMock.mock.calls.find(([u]) => u === '/api/auth/reauth');
    expect(JSON.parse(String(reauth![1]!.body))).toEqual({ password: 'la mia password lunga', code: '123456' });

    // Copy: the feedback text is announced next to the button.
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await userEvent.click(screen.getByRole('button', { name: 'Copia i codici' }));
    expect(writeText).toHaveBeenCalledWith(codes.join('\n'));
    expect(await screen.findByText('Copiato')).toBeInTheDocument();

    // "Fatto" only after confirming the codes were saved.
    const done = screen.getByRole('button', { name: 'Fatto' });
    expect(done).toBeDisabled();
    await userEvent.click(screen.getByRole('switch', { name: 'Ho salvato i codici in un posto sicuro' }));
    await userEvent.click(done);
    expect(screen.queryByText('ABCDE-FGH0J')).not.toBeInTheDocument();
  });

  it('cancelling the confirmation does nothing', async () => {
    openSecurity({ 'POST /api/auth/2fa/disable': () => err(403, 'auth.reauth_required') });
    await userEvent.click(await screen.findByRole('button', { name: 'Disattiva' }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Disattiva 2FA' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Attiva')).toBeInTheDocument();
  });

  it('asks before anything that cannot be taken back, and cancelling does nothing', async () => {
    // The app's own check of the achievements at the start is not one of the user's actions.
    const posted = () =>
      fetchMock.mock.calls
        .filter(([u, i]) => i?.method && i.method !== 'GET' && u !== '/api/achievements/check')
        .map(([u]) => u);
    const fetchMock = openSecurity(
      { 'POST /api/auth/logout-others': () => new Response(null, { status: 204 }) },
      'dispositivi',
    );
    const ask = async (button: string, title: string) => {
      const trigger = await screen.findByRole('button', { name: button });
      await userEvent.click(trigger);
      const confirm = await screen.findByRole('alertdialog', { name: title });
      expect(posted()).toEqual([]);
      return { trigger, confirm };
    };
    const cancel = async (button: string, title: string) => {
      const { trigger, confirm } = await ask(button, title);
      await userEvent.click(within(confirm).getByRole('button', { name: 'Annulla' }));
      await waitFor(() => expect(trigger).toHaveFocus());
    };
    await cancel('Chiudi la sessione di Firefox · Android', 'Chiudere la sessione di Firefox · Android?');
    await cancel('Esci da tutti gli altri dispositivi', 'Scollegare gli altri dispositivi?');
    await userEvent.click(screen.getByRole('link', { name: '2FA' }));
    await cancel('Nuovi codici di recupero', 'Creare nuovi codici?');
    await cancel('Disattiva', 'Disattivare la verifica in due passaggi?');
    expect(posted()).toEqual([]);

    await userEvent.click(screen.getByRole('link', { name: 'Dispositivi' }));
    const { confirm } = await ask('Esci da tutti gli altri dispositivi', 'Scollegare gli altri dispositivi?');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Scollega' }));
    await waitFor(() => expect(posted()).toEqual(['/api/auth/logout-others']));
  });

  it('asks for the password before showing the setup, and closing that leaves it', async () => {
    let elevated = false;
    const off: Me = { ...ME, twoFactorEnabled: false };
    openSecurity({
      'GET /api/auth/me': () => json(off),
      'POST /api/auth/2fa/setup': () =>
        elevated
          ? json({ otpauthUri: 'otpauth://totp/x', qrSvg: '<svg></svg>', secret: 'ABCD EFGH' })
          : err(403, 'auth.reauth_required'),
      'POST /api/auth/reauth': () => {
        elevated = true;
        return json(off);
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Attiva' }));
    let dialog = await screen.findByRole('dialog', { name: 'Conferma che sei tu' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    expect(await screen.findByRole('button', { name: 'Attiva' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Attiva' }));
    dialog = await screen.findByRole('dialog', { name: 'Conferma che sei tu' });
    await userEvent.type(within(dialog).getByLabelText('Password'), 'la mia password lunga');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Conferma' }));
    await waitFor(() => expect(screen.getByLabelText('Codice a 6 cifre')).toBeEnabled());
  });

  it('accepts a recovery code instead of the app code', async () => {
    let elevated = false;
    let attempts = 0;
    const fetchMock = openSecurity({
      'POST /api/auth/2fa/disable': () =>
        elevated ? new Response(null, { status: 204 }) : err(403, 'auth.reauth_required'),
      'POST /api/auth/reauth': () => {
        attempts += 1;
        if (attempts === 1) {
          const fields = { recoveryCode: 'auth.errors.recovery_format' };
          return json({ error: { code: 'validation', message: 'x', requestId: 'r', fields } }, 400);
        }
        elevated = true;
        return json(ME);
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Disattiva' }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Disattiva 2FA' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Conferma che sei tu' });
    await userEvent.type(within(dialog).getByLabelText('Password'), 'la mia password lunga');
    await userEvent.type(within(dialog).getByLabelText('Codice a 6 cifre'), '123');
    await userEvent.click(within(dialog).getByRole('button', { name: /Usa un codice di recupero/ }));
    expect(within(dialog).queryByLabelText('Codice a 6 cifre')).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('Codice di recupero')).toHaveFocus();

    // Switching back and forth empties both code fields; the password stays.
    await userEvent.type(within(dialog).getByLabelText('Codice di recupero'), 'abc');
    await userEvent.click(within(dialog).getByRole('button', { name: "Usa il codice dell'app" }));
    expect(within(dialog).getByLabelText('Codice a 6 cifre')).toHaveValue('');
    await userEvent.click(within(dialog).getByRole('button', { name: /Usa un codice di recupero/ }));
    expect(within(dialog).getByLabelText('Codice di recupero')).toHaveValue('');
    expect(within(dialog).getByLabelText('Password')).toHaveValue('la mia password lunga');

    const confirm = within(dialog).getByRole('button', { name: 'Conferma' });
    // Only spaces passes the browser's own "required" check.
    await userEvent.type(within(dialog).getByLabelText('Codice di recupero'), '   ');
    await userEvent.click(confirm);
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Campo obbligatorio');
    await userEvent.clear(within(dialog).getByLabelText('Codice di recupero'));
    await userEvent.type(within(dialog).getByLabelText('Codice di recupero'), 'abc');
    await userEvent.click(confirm);
    expect(await within(dialog).findByText('Il codice di recupero ha 10 caratteri.')).toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText('Codice di recupero'));
    await userEvent.type(within(dialog).getByLabelText('Codice di recupero'), 'abcde-fgh2j');
    await userEvent.click(confirm);
    expect(await screen.findByText('Verifica in due passaggi disattivata.')).toBeInTheDocument();
    const calls = fetchMock.mock.calls.filter(([u]) => u === '/api/auth/reauth');
    expect(JSON.parse(String(calls.at(-1)![1]!.body))).toEqual({
      password: 'la mia password lunga',
      recoveryCode: 'abcde-fgh2j',
    });
  });

  it('forgets password, code and error when the confirmation is closed', async () => {
    openSecurity({
      'POST /api/auth/2fa/disable': () => err(403, 'auth.reauth_required'),
      'POST /api/auth/reauth': () => err(401, 'auth.invalid_credentials'),
    });
    const open = async () => {
      await userEvent.click(await screen.findByRole('button', { name: 'Disattiva' }));
      await userEvent.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Disattiva 2FA' }),
      );
      return screen.findByRole('dialog', { name: 'Conferma che sei tu' });
    };
    let dialog = await open();
    await userEvent.type(within(dialog).getByLabelText('Password'), 'sbagliata');
    await userEvent.type(within(dialog).getByLabelText('Codice a 6 cifre'), '123456');
    await waitFor(() => expect(within(dialog).getByRole('alert')).not.toHaveTextContent(/^$/));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    dialog = await open();
    expect(within(dialog).getByLabelText('Password')).toHaveValue('');
    expect(within(dialog).getByLabelText('Codice a 6 cifre')).toHaveValue('');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/^$/);
  });

  it.each(['user', 'admin'] as const)('changes phone after a confirmation, then asks to set up (%s)', async (role) => {
    let step: Me['step'] = 'done';
    let elevated = false;
    const fetchMock = openSecurity({
      'GET /api/auth/me': () => json({ ...ME, role, step, twoFactorEnabled: step === 'done' }),
      'POST /api/auth/2fa/replace': () => {
        if (!elevated) return err(403, 'auth.reauth_required');
        step = 'setup_2fa';
        return new Response(null, { status: 204 });
      },
      'POST /api/auth/reauth': () => {
        elevated = true;
        return json({ ...ME, role });
      },
    });
    const replaced = () => fetchMock.mock.calls.filter(([u]) => u === '/api/auth/2fa/replace');
    await userEvent.click(await screen.findByRole('button', { name: 'Cambia telefono' }));
    let confirm = await screen.findByRole('alertdialog', { name: 'Cambiare telefono?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Annulla' }));
    expect(replaced()).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Cambia telefono' }));
    confirm = await screen.findByRole('alertdialog');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Continua' }));
    const dialog = await screen.findByRole('dialog', { name: 'Conferma che sei tu' });
    await userEvent.type(within(dialog).getByLabelText('Password'), 'la mia password lunga');
    await userEvent.type(within(dialog).getByLabelText('Codice a 6 cifre'), '123456');
    // AuthGate takes over: the security page is gone.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cambia telefono' })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Dispositivi' })).not.toBeInTheDocument());
    expect(replaced()).toHaveLength(2);
  });

  it('checks the new password live and blocks a password that breaks the rules', async () => {
    const fetchMock = openSecurity({}, 'password');
    await userEvent.type(await screen.findByLabelText('Password attuale'), 'vecchia password');
    const input = screen.getByLabelText('Nuova password');
    await userEvent.type(input, 'mario');
    expect(screen.getByText('avere almeno 12 caratteri (ora 5)')).toBeInTheDocument();
    const usernameRule = screen.getByText('non contenere il tuo nome utente').closest('li')!;
    expect(usernameRule).toHaveTextContent('non ancora');
    await userEvent.click(screen.getByRole('button', { name: 'Salva la password' }));
    expect(await screen.findByText('Non rispetta ancora tutti i requisiti.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/auth/password')).toBe(false);
  });

  it('shows the server verdict next to the field (e.g. found in a data breach)', async () => {
    openSecurity(
      {
        'POST /api/auth/password': () =>
          json(
            {
              error: {
                code: 'validation',
                message: 'x',
                requestId: 'r',
                fields: { newPassword: 'auth.errors.password_pwned' },
              },
            },
            400,
          ),
      },
      'password',
    );
    await userEvent.type(await screen.findByLabelText('Password attuale'), 'vecchia password');
    await userEvent.type(screen.getByLabelText('Nuova password'), 'una frase nuova e lunga');
    await userEvent.click(screen.getByRole('button', { name: 'Salva la password' }));
    expect(await screen.findByText('Già comparsa in violazioni di dati: cambiala.')).toBeInTheDocument();
  });

  it('offers 2FA when it is off, and admins cannot turn it off', async () => {
    mockApi({
      'GET /api/auth/me': () => json({ ...ME, role: 'admin' }),
      'GET /api/auth/sessions': () => json({ sessions: SESSIONS }),
    });
    window.history.pushState({}, '', '/impostazioni/sicurezza');
    render(<App />);
    expect(
      await screen.findByText('Per gli amministratori è obbligatoria e non si può disattivare.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disattiva' })).not.toBeInTheDocument();
  });
});

describe('Two-step sign-in with a recovery code', () => {
  it('switches to the recovery form and sends the code', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => json({ ...ME, step: 'totp' }),
      'POST /api/auth/2fa': () => json({ step: 'done', me: ME }),
    });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: /Usa un codice di recupero/ }));
    await userEvent.type(screen.getByLabelText('Codice di recupero'), 'abcde-fgh2j');
    await userEvent.click(screen.getByRole('button', { name: 'Verifica' }));
    expect(await screen.findByRole('heading', { name: 'I tuoi luoghi' })).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([u]) => u === '/api/auth/2fa');
    expect(JSON.parse(String(call![1]!.body))).toEqual({ recoveryCode: 'abcde-fgh2j' });
  });

  it('an expired challenge goes back to the login screen with a message', async () => {
    let expired = false;
    mockApi({
      'GET /api/auth/me': () => (expired ? err(401, 'auth.unauthenticated') : json({ ...ME, step: 'totp' })),
      'POST /api/auth/2fa': () => {
        expired = true;
        return err(401, 'auth.challenge_expired');
      },
    });
    render(<App />);
    await userEvent.type(await screen.findByLabelText('Codice a 6 cifre'), '000000');
    expect(await screen.findByRole('heading', { name: 'Bentornato!' })).toBeInTheDocument();
    expect(screen.getByText(/La verifica .* scaduta/)).toBeInTheDocument();
  });
});
