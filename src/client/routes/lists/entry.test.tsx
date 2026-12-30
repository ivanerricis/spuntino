import { focusManager } from '@tanstack/react-query';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Me } from '@shared/auth';
import { initI18n } from '../../i18n';
import type * as Offline from '../../lib/offline';
import { setPreferences } from '../../lib/preferences';
import { apiError, json, ME, mockApi, noContent, openAt } from '../../test/harness';
import { DETAIL, MARTA, PLACES, reset, SUMMARY } from '../../test/lists';

const offline = vi.hoisted(() => ({ readOnly: false }));
vi.mock('@/lib/offline', async (original) => {
  const real = await original<typeof Offline>();
  return { ...real, useReadOnly: () => offline.readOnly || real.useReadOnly() };
});

beforeAll(async () => {
  initI18n('it');
  await import('.');
}, 60_000);
afterEach(async () => {
  offline.readOnly = false;
  vi.useRealTimers();
  await reset();
});

const news = { 'GET /api/lists': () => json({ lists: [SUMMARY], invites: [] }) };
const PREVIEW = { name: 'Noi due', from: MARTA, memberCount: 1, placeCount: 2, listId: null };
const main = () => within(screen.getByRole('main'));
const bars = () => screen.getAllByRole('navigation', { name: 'Navigazione principale' });

describe('The ways to the shared lists', () => {
  it.each([
    ['/', 'I tuoi luoghi'],
    ['/da-visitare', 'Da visitare'],
  ])('%s has the trash in the title row and the lists with their dot', async (path, title) => {
    mockApi(news);
    openAt(path);
    await screen.findByRole('heading', { level: 1, name: title });
    expect(main().getByRole('link', { name: 'Cestino' })).toHaveAttribute('href', '/cestino');
    const link = await main().findByRole('link', { name: 'Liste condivise, ci sono novità' });
    expect(link).toHaveAttribute('href', '/liste');
  });

  it('has no dot without news', async () => {
    mockApi({});
    openAt('/');
    await screen.findByRole('heading', { level: 1, name: 'I tuoi luoghi' });
    expect(main().getByRole('link', { name: 'Liste condivise' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /ci sono novità/ })).not.toBeInTheDocument();
  });

  it('is in the sidebar, and in the bottom bar when chosen', async () => {
    setPreferences({ navFourth: 'lists' });
    mockApi(news);
    openAt('/liste');
    await screen.findByRole('heading', { level: 1, name: 'Liste condivise' });
    const [side, bottom] = bars();
    expect(await within(side!).findByRole('link', { name: /^Liste condivise.*ci sono novità/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(bottom!).getByRole('link', { name: /^Liste.*ci sono novità/ })).toHaveAttribute('href', '/liste');
  });

  // The index, a list and a place are in the copy on the device; adding and inviting are not.
  it('a page that changes a list, without a connection, says it needs one', async () => {
    offline.readOnly = true;
    const fetchMock = mockApi(news);
    openAt('/liste/l1/aggiungi');
    expect(await screen.findByRole('heading', { name: 'Qui serve la connessione' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith('/api/lists'))).toBe(false);
  });

  it('nothing of the lists stays after signing out', async () => {
    let signedIn = true;
    mockApi({
      'GET /api/auth/me': () => (signedIn ? json(ME) : apiError(401, 'auth.unauthenticated')),
      'POST /api/auth/logout': () => {
        signedIn = false;
        return noContent();
      },
      'GET /api/lists': () => (signedIn ? json({ lists: [SUMMARY], invites: [] }) : apiError(401, 'x')),
      'GET /api/lists/l1': () => json(DETAIL),
      'GET /api/lists/l1/places': () => json(PLACES),
      'POST /api/lists/l1/seen': () => noContent(),
    });
    openAt('/liste/l1');
    await screen.findByRole('link', { name: 'Osteria Nuova' });
    await userEvent.click(within(bars()[0]!).getByRole('link', { name: 'Profilo' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Esci' }));
    await screen.findByRole('heading', { name: 'Bentornato!' });
    window.history.pushState({}, '', '/liste/l1');
    act(() => void window.dispatchEvent(new PopStateEvent('popstate')));
    expect(screen.queryByText('Osteria Nuova')).not.toBeInTheDocument();
    expect(screen.queryByText('Noi due')).not.toBeInTheDocument();
  });
});

describe('An invite link before signing in is complete', () => {
  it('survives the second step', async () => {
    let step: Me['step'] = 'totp';
    mockApi({
      'GET /api/auth/me': () => json({ ...ME, step }),
      'POST /api/auth/2fa': () => {
        step = 'done';
        return json({ me: ME });
      },
      'POST /api/lists/link/preview': () => json(PREVIEW),
    });
    openAt('/liste/invito#tok-123');
    await userEvent.click(await screen.findByLabelText('Codice a 6 cifre'));
    await userEvent.paste('123456');
    expect(await screen.findByRole('button', { name: 'Entra nella lista' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#tok-123');
  });

  it('survives the first access and its welcome step', async () => {
    let step: Me['step'] = 'done';
    let signedIn = false;
    vi.useFakeTimers({ toFake: ['Date'] });
    mockApi({
      'GET /api/auth/me': () => (signedIn ? json({ ...ME, step }) : apiError(401, 'auth.unauthenticated')),
      'POST /api/lists/link/preview': () => json(PREVIEW),
    });
    openAt('/liste/invito#tok-123');
    await screen.findByRole('button', { name: 'Accedi' });
    // The step changes on the server; coming back to the tab makes the app ask again.
    const go = (next: Me['step']) => {
      signedIn = true;
      step = next;
      vi.setSystemTime(Date.now() + 3_600_000);
      act(() => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
    };
    go('setup_2fa');
    await screen.findByRole('heading', { name: 'Attiva la verifica in due passaggi' });
    go('done');
    // Once its form is there: the button shown while the profile loads is replaced by another.
    await screen.findByRole('button', { name: 'Inizia' }, { timeout: 15_000 });
    await userEvent.click(screen.getByRole('button', { name: 'Salta per ora' }));
    expect(await screen.findByRole('button', { name: 'Entra nella lista' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#tok-123');
  }, 30_000);
});
