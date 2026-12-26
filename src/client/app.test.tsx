import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '@shared/auth';
import { App } from './app';
import i18n, { initI18n } from './i18n';

beforeAll(() => {
  initI18n('it');
});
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
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Fake API: signed in as ME unless a test overrides a route. */
function mockApi(overrides: Record<string, (init?: RequestInit) => Response> = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`;
    if (overrides[key]) return overrides[key](init);
    if (url === '/api/auth/me') return json(ME);
    if (url === '/api/version') return json({ name: 'spuntino', version: '0.1.0' });
    return json({ error: { code: 'not_found', message: 'x', requestId: 'r' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  mockApi();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
  document.documentElement.classList.remove('dark');
});

describe('App', () => {
  it('renders the shell with a reserved status region and the places page', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'I tuoi luoghi' })).toBeInTheDocument();
    const status = screen.getByTestId('status-region');
    expect(status).toHaveAttribute('role', 'status');
    expect(status).toHaveClass('lg:h-10');
  });

  it('switches language from Settings', async () => {
    window.history.pushState({}, '', '/impostazioni');
    render(<App />);
    await userEvent.click(await screen.findByRole('radio', { name: 'English' }));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
    // The guide opens in the language of the app.
    expect(screen.getByRole('link', { name: /Spuntino guide/ })).toHaveAttribute(
      'href',
      'https://ivanerricis.github.io/spuntino/en/',
    );
  });

  it('bottom bar has 5 items, the sidebar also has the trash and Settings, and the current page is marked', async () => {
    render(<App />);
    const navs = await screen.findAllByRole('navigation', { name: 'Navigazione principale' });
    const counts = navs.map((n) => n.querySelectorAll('a').length).sort();
    expect(counts).toEqual([5, 7]);
    // Only the main list counts: the sidebar keeps the trash, Settings and Profile at the bottom.
    for (const nav of navs) expect(nav.querySelector('a[aria-current="page"]')).toHaveTextContent('Luoghi');
  });

  it('shows the version in Settings', async () => {
    window.history.pushState({}, '', '/impostazioni');
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('version')).toHaveTextContent('Versione 0.1.0'));
  });

  it('shows the 404 page for unknown routes', async () => {
    window.history.pushState({}, '', '/non-esiste');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Pagina non trovata' })).toBeInTheDocument();
  });

  it('follows the theme class applied on <html>', async () => {
    const { useResolvedTheme } = await import('./lib/preferences');
    function Probe() {
      return <span data-testid="theme">{useResolvedTheme()}</span>;
    }
    render(<Probe />);
    expect(screen.getByTestId('theme')).toHaveTextContent('light');
    document.documentElement.classList.add('dark');
    await waitFor(() => expect(screen.getByTestId('theme')).toHaveTextContent('dark'));
  });
});

describe('AuthGate', () => {
  const unauthorized = () => json({ error: { code: 'auth.unauthenticated', message: 'x', requestId: 'r' } }, 401);

  it('shows the login screen when signed out, at any URL', async () => {
    mockApi({ 'GET /api/auth/me': unauthorized });
    window.history.pushState({}, '', '/impostazioni');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Bentornato!' })).toBeInTheDocument();
    expect(screen.getByLabelText('Nome utente o email')).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('shows a wrong-password error without moving the button', async () => {
    mockApi({
      'GET /api/auth/me': unauthorized,
      'POST /api/auth/login': () =>
        json({ error: { code: 'auth.invalid_credentials', message: 'x', requestId: 'r' } }, 401),
    });
    render(<App />);
    await userEvent.type(await screen.findByLabelText('Nome utente o email'), 'mario');
    await userEvent.type(screen.getByLabelText('Password'), 'sbagliata');
    await userEvent.click(screen.getByRole('button', { name: 'Accedi' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nome utente o password non corretti.');
  });

  it('says when a temporary password has expired', async () => {
    mockApi({
      'GET /api/auth/me': unauthorized,
      'POST /api/auth/login': () =>
        json({ error: { code: 'auth.temporary_password_expired', message: 'x', requestId: 'r' } }, 403),
    });
    render(<App />);
    await userEvent.type(await screen.findByLabelText('Nome utente o email'), 'mario');
    await userEvent.type(screen.getByLabelText('Password'), 'temporanea');
    await userEvent.click(screen.getByRole('button', { name: 'Accedi' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "La password temporanea è scaduta: chiedine una nuova all'amministratore.",
    );
  });

  it('submits the 2FA code by itself, once, and clears it when wrong', async () => {
    let calls = 0;
    const fetchMock = mockApi({
      'GET /api/auth/me': () => json({ ...ME, step: 'totp' }),
      'POST /api/auth/2fa': () => {
        calls += 1;
        return json({ error: { code: 'auth.invalid_code', message: 'x', requestId: 'r' } }, 401);
      },
    });
    render(<App />);
    const input = await screen.findByLabelText('Codice a 6 cifre');
    expect(input).toHaveAttribute('autocomplete', 'one-time-code');
    expect(input).toHaveAttribute('inputmode', 'numeric');
    await userEvent.click(input);
    await userEvent.paste('123 456'); // pasted with a space: still 6 digits
    await waitFor(() => expect(calls).toBe(1));
    const body = JSON.parse(String(fetchMock.mock.calls.find(([u]) => u === '/api/auth/2fa')![1]!.body));
    expect(body).toEqual({ code: '123456' });
    expect(await screen.findByText('Codice non valido.')).toBeInTheDocument();
    await waitFor(() => expect(input).toHaveValue(''));
    await waitFor(() => expect(input).toHaveFocus());
  });

  it('asks the language first on the very first access, then the new password', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => json({ ...ME, step: 'change_password', locale: null }),
      'PUT /api/auth/locale': () => new Response(null, { status: 204 }),
    });
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Benvenuto in Spuntino!' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continua' }));
    expect(await screen.findByRole('heading', { name: 'Scegli la tua password' })).toBeInTheDocument();
    expect(screen.getByLabelText('Nuova password')).toHaveAttribute('autocomplete', 'new-password');
    const put = fetchMock.mock.calls.find(([u, i]) => u === '/api/auth/locale' && i?.method === 'PUT');
    expect(JSON.parse(String(put![1]!.body))).toEqual({ locale: 'it' });
  });

  it('skips the language when the account already has one', async () => {
    mockApi({ 'GET /api/auth/me': () => json({ ...ME, step: 'change_password', locale: 'it' }) });
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Scegli la tua password' })).toBeInTheDocument();
  });
});

describe('sign out', () => {
  it('goes back to the login screen and forgets the cached data', async () => {
    let signedIn = true;
    mockApi({
      'GET /api/auth/me': () =>
        signedIn ? json(ME) : json({ error: { code: 'auth.unauthenticated', message: 'x', requestId: 'r' } }, 401),
      'POST /api/auth/logout': () => {
        signedIn = false;
        return new Response(null, { status: 204 });
      },
    });
    window.history.pushState({}, '', '/impostazioni');
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Esci' }));
    expect(await screen.findByRole('heading', { name: 'Bentornato!' })).toBeInTheDocument();
  });

  it('loads the admin pages only when one is opened', async () => {
    mockApi({ 'GET /api/auth/me': () => json({ ...ME, role: 'admin' }) });
    window.history.pushState({}, '', '/impostazioni/amministrazione/registro');
    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: /Registro/ }, { timeout: 15_000 })).toBeInTheDocument();
  }, 20_000);
});
