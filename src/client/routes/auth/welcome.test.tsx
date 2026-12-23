import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me } from '@shared/auth';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n, { initI18n } from '../../i18n';
import { ME, PROFILE, apiError, bodyOf, calls, json, mockApi, openAt } from '../../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

/** First access: /me says "change_password" until the new password is saved, then "done". */
function firstAccess(extra: Parameters<typeof mockApi>[0] = {}) {
  let me: Me = { ...ME, step: 'change_password', locale: 'it' };
  const fetchMock = mockApi({
    'GET /api/auth/me': () => json(me),
    'POST /api/auth/password': () => {
      me = { ...ME };
      return json({ ok: true });
    },
    'GET /api/places': () => json({ items: [], total: 0, counts: { toVisit: 0, visited: 0 } }),
    ...extra,
  });
  return fetchMock;
}

describe('Welcome step', () => {
  it('appears once after the first access and can be skipped', async () => {
    firstAccess();
    openAt('/');
    // Language already chosen (locale set): straight to the new password.
    await userEvent.type(await screen.findByLabelText('Password temporanea'), 'temporanea 123');
    await userEvent.type(screen.getByLabelText('Nuova password'), 'una frase nuova e lunga');
    await userEvent.click(screen.getByRole('button', { name: 'Salva la password' }));

    expect(await screen.findByRole('heading', { name: 'Ultimo passo: il tuo profilo' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Salta per ora' }));
    expect(await screen.findByRole('heading', { name: 'I tuoi luoghi' })).toBeInTheDocument();
  });

  it('saves display name and home city', async () => {
    const fetchMock = firstAccess({
      'PUT /api/profile': (init) => json({ ...PROFILE, ...(bodyOf(init) as object) }),
    });
    openAt('/');
    await userEvent.type(await screen.findByLabelText('Password temporanea'), 'temporanea 123');
    await userEvent.type(screen.getByLabelText('Nuova password'), 'una frase nuova e lunga');
    await userEvent.click(screen.getByRole('button', { name: 'Salva la password' }));

    await userEvent.type(await screen.findByLabelText('Nome da mostrare'), 'Mario');
    await userEvent.clear(screen.getByLabelText('Città di casa'));
    await userEvent.type(screen.getByLabelText('Città di casa'), 'Bologna');
    await userEvent.click(screen.getByRole('button', { name: 'Inizia' }));
    await waitFor(() => expect(calls(fetchMock, 'PUT', '/api/profile')).toHaveLength(1));
    expect(bodyOf(calls(fetchMock, 'PUT', '/api/profile')[0]![1])).toMatchObject({
      displayName: 'Mario',
      homeCity: 'Bologna',
    });
    expect(await screen.findByRole('heading', { name: 'I tuoi luoghi' })).toBeInTheDocument();
  });

  async function reachWelcome() {
    openAt('/');
    await userEvent.type(await screen.findByLabelText('Password temporanea'), 'temporanea 123');
    await userEvent.type(screen.getByLabelText('Nuova password'), 'una frase nuova e lunga');
    await userEvent.click(screen.getByRole('button', { name: 'Salva la password' }));
    await screen.findByRole('heading', { name: 'Ultimo passo: il tuo profilo' });
  }
  const skipIn = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Salta per ora' }));
    expect(await screen.findByRole('heading', { name: 'I tuoi luoghi' })).toBeInTheDocument();
  };

  it('starts from the current values and sends only what changed', async () => {
    const fetchMock = firstAccess({
      'GET /api/profile': () => json({ ...PROFILE, displayName: 'Mario' }),
      'PUT /api/profile': (init) => json({ ...PROFILE, ...(bodyOf(init) as object) }),
    });
    await reachWelcome();
    expect(await screen.findByLabelText('Nome da mostrare')).toHaveValue('Mario');
    const city = screen.getByLabelText('Città di casa');
    expect(city).toHaveValue('Napoli');
    await userEvent.clear(city);
    await userEvent.type(city, 'Bologna');
    await userEvent.click(screen.getByRole('button', { name: 'Inizia' }));
    expect(await screen.findByRole('heading', { name: 'I tuoi luoghi' })).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'PUT', '/api/profile')[0]![1])).toEqual({ homeCity: 'Bologna' });
  });

  it('with nothing changed, saves nothing', async () => {
    const fetchMock = firstAccess();
    await reachWelcome();
    await userEvent.click(await screen.findByRole('button', { name: 'Inizia' }));
    expect(await screen.findByRole('heading', { name: 'I tuoi luoghi' })).toBeInTheDocument();
    expect(calls(fetchMock, 'PUT', '/api/profile')).toHaveLength(0);
  });

  it('can be skipped while the profile is loading', async () => {
    firstAccess({ 'GET /api/profile': () => new Promise<Response>(() => {}) });
    await reachWelcome();
    await skipIn();
  });

  it('can be retried or skipped when the profile does not load', async () => {
    let fail = true;
    firstAccess({ 'GET /api/profile': () => (fail ? apiError(400, 'validation') : json(PROFILE)) });
    await reachWelcome();
    const retry = await screen.findByRole('button', { name: 'Riprova' });
    expect(screen.getByRole('button', { name: 'Salta per ora' })).toBeEnabled();
    fail = false;
    await userEvent.click(retry);
    expect(await screen.findByLabelText('Nome da mostrare')).toBeInTheDocument();
    await skipIn();
  });

  it('can be skipped when saving fails', async () => {
    firstAccess({ 'PUT /api/profile': () => apiError(500, 'internal') });
    await reachWelcome();
    await userEvent.type(await screen.findByLabelText('Nome da mostrare'), 'Mario');
    await userEvent.click(screen.getByRole('button', { name: 'Inizia' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Inizia' })).toBeEnabled());
    await skipIn();
  });

  it('is not shown to a user who is already signed in', async () => {
    mockApi({ 'GET /api/places': () => json({ items: [], total: 0, counts: { toVisit: 0, visited: 0 } }) });
    openAt('/');
    expect(await screen.findByRole('heading', { name: 'I tuoi luoghi' })).toBeInTheDocument();
    expect(screen.queryByText('Ultimo passo: il tuo profilo')).not.toBeInTheDocument();
  });
});
