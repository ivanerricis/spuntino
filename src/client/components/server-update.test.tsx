import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
  // jsdom has no modal dialogs (tests/e2e/server-update.spec.ts uses the real one).
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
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
  it('covers the page from the announcement to the end, and what was typed is still there', async () => {
    let phase: 'before' | 'announced' | 'away' | 'back' = 'before';
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        if (phase === 'away') throw new TypeError('Failed to fetch');
        const update = phase === 'announced';
        if (url === '/api/auth/me') return fromApp(USER, update);
        if (url === '/api/version') return fromApp({ version: '1.2.0', releaseNotesUrl: null }, update);
        if (url === '/api/categories') return fromApp({ categories: [], recent: [] }, update);
        return fromApp({ items: [] }, update);
      }),
    );
    window.history.pushState({}, '', '/aggiungi');
    render(<App />);
    const name = await screen.findByRole('textbox', { name: 'Nome' });
    await userEvent.type(name, 'Sorbillo');
    expect(screen.queryByRole('heading', { name: 'Aggiornamento in corso' })).toBeNull();

    const ask = () => act(async () => void (await apiFetch('/api/version').catch(() => undefined)));
    phase = 'announced';
    await ask();
    const screenDialog = await screen.findByRole('dialog', { name: 'Aggiornamento in corso' });
    expect(screenDialog).toHaveTextContent('non si possono fare modifiche');
    // The Spuntino loader, decorative: the heading and the text say what is happening.
    expect(screen.getByTestId('spuntino-loader')).toHaveAttribute('aria-hidden', 'true');
    // Escape reaches neither it nor what is open below.
    const below = vi.fn();
    document.addEventListener('keydown', below);
    document.addEventListener('pointerdown', below);
    await userEvent.keyboard('{Escape}');
    await userEvent.pointer({
      keys: '[MouseLeft]',
      target: screen.getByRole('heading', { name: 'Aggiornamento in corso' }),
    });
    document.removeEventListener('keydown', below);
    document.removeEventListener('pointerdown', below);
    expect(below).not.toHaveBeenCalled();

    phase = 'away';
    await ask();
    expect(screenDialog).toBeInTheDocument();
    expect(screen.queryByText(/Non riesco a raggiungere Spuntino/)).toBeNull();

    phase = 'back';
    urls.length = 0;
    await ask();
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Aggiornamento in corso' })).toBeNull());
    expect(name).toBeInTheDocument();
    expect(name).toHaveValue('Sorbillo');
    // The new version may answer differently: everything is asked again.
    await vi.waitFor(() => expect(urls).toContain('/api/auth/me'));
  }, 20_000);
});
