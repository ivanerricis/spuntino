import { act, render, renderHook, screen } from '@testing-library/react';
import { toast } from 'sonner';
import type { Me } from '@shared/auth';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../app';
import { initI18n } from '../i18n';
import { apiFetch } from '../lib/api';
import {
  noteServerAnswer,
  noteServerUnreachable,
  resetServerUpdateForTests,
  useServerUpdate,
} from '../lib/server-update';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
  act(() => void toast.dismiss());
  act(() => resetServerUpdateForTests());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.pushState({}, '', '/');
});

const USER: Me = {
  id: 'u1',
  username: 'anna',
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

/** An answer from Spuntino itself: it always carries its version, and the update header when one is coming. */
const fromApp = (body: unknown, update = false, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'X-App-Version': '1.1.0',
      ...(update ? { 'X-App-Update': 'running' } : {}),
    },
  });

describe('server update store', () => {
  it('without an announcement, a server that does not answer is just down', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    await expect(apiFetch('/api/version')).rejects.toThrow();
    expect(sessionStorage.getItem('spuntino.serverUpdate')).toBeNull();
  });

  it('remembers the announcement, counts proxy errors as away, and forgets it when Spuntino answers plainly', async () => {
    let answer: () => Response = () => fromApp({}, true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer()),
    );
    await apiFetch('/api/version');
    expect(Number(sessionStorage.getItem('spuntino.serverUpdate'))).toBeGreaterThan(0);
    // 502 from the proxy (no Spuntino headers): away.
    answer = () => new Response('Bad Gateway', { status: 502 });
    await expect(apiFetch('/api/version')).rejects.toThrow();
    // Back, without the header: the update is over.
    answer = () => fromApp({});
    await apiFetch('/api/version');
    expect(sessionStorage.getItem('spuntino.serverUpdate')).toBeNull();
  });

  it('an announcement older than any update no longer counts', () => {
    const { result } = renderHook(() => useServerUpdate());
    act(() => noteServerAnswer('running'));
    expect(result.current).toEqual({ announced: true, updating: false });
    const later = Date.now() + 2 * 60 * 60_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    act(() => noteServerUnreachable());
    expect(result.current.updating).toBe(false);
    act(() => noteServerAnswer(null));
    expect(result.current).toEqual({ announced: false, updating: false });
    expect(sessionStorage.getItem('spuntino.serverUpdate')).toBeNull();
  });
});

describe('update in progress, for everybody', () => {
  it('announces the update, shows its screen while the server is away, and comes back by itself', async () => {
    let phase: 'announced' | 'away' | 'back' = 'announced';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (phase === 'away') throw new TypeError('Failed to fetch');
        const update = phase === 'announced';
        if (url === '/api/auth/me') return fromApp(USER, update);
        if (url === '/api/version') return fromApp({ version: '1.2.0', releaseNotesUrl: null }, update);
        if (url.startsWith('/api/places')) return fromApp({ items: [], nextCursor: null, total: 0 }, update);
        return fromApp({ items: [] }, update);
      }),
    );
    window.history.pushState({}, '', '/impostazioni');
    render(<App />);
    expect(await screen.findByText('Spuntino si sta aggiornando')).toBeInTheDocument();
    expect(screen.getByText(/salva quello che stai scrivendo/)).toBeInTheDocument();

    phase = 'away';
    // Any request now fails: the app knows why.
    await act(async () => {
      await apiFetch('/api/version').catch(() => undefined);
    });
    expect(await screen.findByRole('heading', { name: 'Aggiornamento in corso' })).toBeInTheDocument();
    expect(screen.queryByText(/Non riesco a raggiungere Spuntino/)).toBeNull();
    // The Spuntino loader, decorative: the heading and the text say what is happening.
    expect(screen.getByTestId('spuntino-loader')).toHaveAttribute('aria-hidden', 'true');

    phase = 'back';
    expect(await screen.findByRole('button', { name: 'Riprova ora' })).toBeEnabled();
    act(() => screen.getByRole('button', { name: 'Riprova ora' }).click());
    await vi.waitFor(() => expect(screen.queryByRole('heading', { name: 'Aggiornamento in corso' })).toBeNull(), {
      timeout: 6000,
    });
  }, 15_000);
});
