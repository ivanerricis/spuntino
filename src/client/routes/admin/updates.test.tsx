import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import type { Me } from '@shared/auth';
import type { UpdateOverview } from '@shared/updates';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../../app';
import { initI18n } from '../../i18n';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
  act(() => void toast.dismiss());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.history.pushState({}, '', '/');
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (status: number, code: string, fields?: Record<string, string>) =>
  json({ error: { code, message: 'x', requestId: 'r', ...(fields ? { fields } : {}) } }, status);

const ADMIN: Me = {
  id: 'a1',
  username: 'capo',
  role: 'admin',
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

const overview = (over: Partial<UpdateOverview> = {}): UpdateOverview => ({
  currentVersion: '1.1.0',
  available: { version: '1.2.0', url: 'https://github.example/spuntino/releases/tag/v1.2.0' },
  checkEnabled: true,
  runnerInstalled: true,
  pending: false,
  notPickedUp: null,
  status: null,
  log: null,
  settings: { enabled: false, frequency: 'weekly', timeLocal: '04:30', weekday: 7 },
  timeZone: 'Europe/Rome',
  nextRunAt: null,
  ...over,
});

type Handler = (init?: RequestInit) => Response | Promise<Response>;
function open(routes: Record<string, Handler>) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`;
    if (key === 'GET /api/auth/me') return json(ADMIN);
    const handler = routes[key];
    return handler ? handler(init) : err(404, 'not_found');
  });
  vi.stubGlobal('fetch', fetchMock);
  window.history.pushState({}, '', '/impostazioni/amministrazione/aggiornamenti');
  render(<App />);
  return { fetchMock };
}
const reauth = async (user: ReturnType<typeof userEvent.setup>) => {
  const dialog = await screen.findByRole('dialog', { name: /Conferma/ });
  await user.type(within(dialog).getByLabelText(/Password/), 'segreta');
  await user.type(within(dialog).getByLabelText(/Codice/), '123456');
};
const POLL = { timeout: 6000 };

describe('updates page', () => {
  it('without the panel updater, shows the terminal command and no button', async () => {
    open({ 'GET /api/admin/updates': () => json(overview({ runnerInstalled: false })) });
    expect(await screen.findByText('Versione installata: 1.1.0')).toBeInTheDocument();
    expect(screen.getByText('È disponibile la versione 1.2.0.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Novità/ })).toHaveAttribute(
      'href',
      'https://github.example/spuntino/releases/tag/v1.2.0',
    );
    expect(screen.getByText('sudo /opt/spuntino/current/deploy/update.sh')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aggiorna ora' })).toBeNull();
    expect(screen.getByText(/Funziona quando l’aggiornamento dal pannello è installato/)).toBeInTheDocument();
  });

  it('says when it is up to date, or when the check is off', async () => {
    open({ 'GET /api/admin/updates': () => json(overview({ available: null })) });
    expect(await screen.findByText('Spuntino è aggiornato.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aggiorna ora' })).toBeNull();
  });

  it('checks on request: shows the new version, or says GitHub did not answer', async () => {
    const user = userEvent.setup();
    let fail = true;
    open({
      'GET /api/admin/updates': () => json(overview({ available: null })),
      'POST /api/admin/updates/check': () => (fail ? err(503, 'update_check_failed') : json(overview())),
    });
    const button = await screen.findByRole('button', { name: 'Controlla ora' });
    await user.click(button);
    expect(await screen.findByText('GitHub non risponde: riprova tra poco.')).toBeInTheDocument();
    fail = false;
    await user.click(button);
    expect(await screen.findByRole('button', { name: 'Aggiorna ora' })).toBeInTheDocument();
    expect(screen.getAllByText('È disponibile la versione 1.2.0.').length).toBeGreaterThan(0);
  });

  it('shows the check is off', async () => {
    open({ 'GET /api/admin/updates': () => json(overview({ available: null, checkEnabled: false })) });
    expect(
      await screen.findByText('Il controllo delle nuove versioni è spento (UPDATE_CHECK_REPO=off).'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Controlla ora' })).toBeNull();
    // The schedule cannot run without it, and says so.
    expect(screen.getByText(/Ora non parte: il controllo delle nuove versioni è spento/)).toBeInTheDocument();
  });

  it('asks, re-authenticates, follows the update through the restart and offers a reload', async () => {
    // Fake from before the render, so that the polling timers are fake too and time can be skipped.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let phase: 'idle' | 'pending' | 'down' | 'done' = 'idle';
    let first = true;
    const { fetchMock } = open({
      'GET /api/admin/updates': () => {
        if (phase === 'down') throw new TypeError('Failed to fetch');
        if (phase === 'done')
          return json(
            overview({
              currentVersion: '1.2.0',
              available: null,
              status: {
                state: 'succeeded',
                from: 'v1.1.0',
                to: 'v1.2.0',
                startedAt: '2026-12-16T03:30:00.000Z',
                finishedAt: '2026-12-16T03:33:00.000Z',
                exitCode: 0,
              },
              log: 'Spuntino v1.2.0 è attivo.',
            }),
          );
        return json(overview({ pending: phase === 'pending' }));
      },
      'POST /api/admin/updates/run': () => {
        if (first) {
          first = false;
          return err(403, 'auth.reauth_required');
        }
        phase = 'pending';
        return json(overview({ pending: true }), 202);
      },
      'POST /api/auth/reauth': () => json(ADMIN),
    });
    await user.click(await screen.findByRole('button', { name: 'Aggiorna ora' }));
    const confirm = await screen.findByRole('dialog', { name: 'Aggiornare alla versione 1.2.0?' });
    expect(confirm).toHaveTextContent(/si ferma per qualche minuto/);
    await user.click(within(confirm).getByRole('button', { name: 'Aggiorna' }));
    await reauth(user);
    expect(await screen.findByText(/Aggiornamento richiesto: il server/)).toBeInTheDocument();
    expect(await screen.findByText(/In attesa che il server avvii/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Aggiorna ora' })).toBeDisabled();
    expect(
      fetchMock.mock.calls.filter(([u, i]) => u === '/api/admin/updates/run' && i?.method === 'POST'),
    ).toHaveLength(2);

    phase = 'down';
    expect(await screen.findByText('Il server si sta riavviando…', undefined, POLL)).toBeInTheDocument();

    phase = 'done';
    expect(await screen.findByText('Riuscito: da v1.1.0 a v1.2.0', undefined, POLL)).toBeInTheDocument();
    expect(screen.getByText(/Il server è alla versione 1.2.0/)).toBeInTheDocument();
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload });
    await user.click(screen.getByRole('button', { name: "Ricarica l'app" }));
    expect(reload).toHaveBeenCalled();
    await user.click(screen.getByText('Dettagli'));
    expect(screen.getByText('Spuntino v1.2.0 è attivo.')).toBeVisible();
    // Polling stops once the run is over.
    const polls = fetchMock.mock.calls.filter(([u]) => u === '/api/admin/updates').length;
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(fetchMock.mock.calls.filter(([u]) => u === '/api/admin/updates').length).toBe(polls);
  }, 20_000);

  it('says when the request was not picked up, stops waiting and allows another', async () => {
    const user = userEvent.setup();
    let phase: 'idle' | 'pending' | 'expired' = 'idle';
    open({
      'GET /api/admin/updates': () =>
        json(
          overview({
            pending: phase === 'pending',
            notPickedUp: phase === 'expired' ? '2026-12-16T03:30:00.000Z' : null,
          }),
        ),
      'POST /api/admin/updates/run': () => {
        phase = 'pending';
        return json(overview({ pending: true }), 202);
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Aggiorna ora' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Aggiorna' }));
    expect(await screen.findByText(/In attesa che il server avvii/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    phase = 'expired';
    expect(await screen.findByRole('alert', undefined, POLL)).toHaveTextContent(/non è stata presa in carico/);
    expect(screen.getByRole('button', { name: 'Aggiorna ora' })).toBeEnabled();
    expect(screen.queryByText(/In attesa che il server avvii/)).toBeNull();
  }, 20_000);

  it('shows no old warning when there is nothing to retry', async () => {
    open({
      'GET /api/admin/updates': () => json(overview({ available: null, notPickedUp: '2026-12-16T03:30:00.000Z' })),
    });
    expect(await screen.findByText('Spuntino è aggiornato.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('cancelling the confirmation sends nothing; a busy server is explained', async () => {
    const user = userEvent.setup();
    const { fetchMock } = open({
      'GET /api/admin/updates': () => json(overview()),
      'POST /api/admin/updates/run': () => err(409, 'update_busy'),
    });
    await user.click(await screen.findByRole('button', { name: 'Aggiorna ora' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/admin/updates/run')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Aggiorna ora' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Aggiorna' }));
    expect(await screen.findByText('È già in corso un aggiornamento.')).toBeInTheDocument();
  });

  it('shows a failed or interrupted last run', async () => {
    open({
      'GET /api/admin/updates': () =>
        json(
          overview({
            status: {
              state: 'failed',
              from: 'v1.1.0',
              to: 'v1.1.0',
              startedAt: '2026-12-16T03:30:00.000Z',
              finishedAt: '2026-12-16T03:31:00.000Z',
              exitCode: 1,
            },
            log: 'Errore: SHA256 non corrisponde',
          }),
        ),
    });
    expect(await screen.findByText('Non riuscito: è rimasta la v1.1.0')).toBeInTheDocument();
    expect(screen.getByText(/^Finito /)).toBeInTheDocument();
  });

  it('shows an interrupted run with its start time', async () => {
    open({
      'GET /api/admin/updates': () =>
        json(
          overview({
            status: {
              state: 'interrupted',
              from: 'v1.1.0',
              to: null,
              startedAt: '2026-12-16T03:30:00.000Z',
              finishedAt: null,
              exitCode: null,
            },
          }),
        ),
    });
    expect(await screen.findByText('Interrotto: controlla il server')).toBeInTheDocument();
    expect(screen.getByText(/^Iniziato /)).toBeInTheDocument();
  });

  it('saves a daily schedule after re-authentication, and shows field errors', async () => {
    const user = userEvent.setup();
    let body: unknown;
    let first = true;
    open({
      'GET /api/admin/updates': () => json(overview()),
      'PUT /api/admin/updates/settings': (init) => {
        if (first) {
          first = false;
          return err(400, 'validation', { timeLocal: 'admin.errors.backup_time' });
        }
        body = JSON.parse(init?.body as string);
        return json(
          overview({
            settings: { enabled: true, frequency: 'daily', timeLocal: '05:00', weekday: null },
            nextRunAt: '2026-12-17T04:00:00.000Z',
          }),
        );
      },
    });
    const toggle = await screen.findByRole('switch', { name: 'Aggiornamento programmato' });
    expect(screen.getByRole('combobox', { name: 'Giorno' })).toHaveTextContent(/domenica/i);
    await user.click(toggle);
    await user.click(screen.getByRole('combobox', { name: 'Frequenza' }));
    await user.click(await screen.findByRole('option', { name: 'Ogni giorno' }));
    expect(screen.queryByRole('combobox', { name: 'Giorno' })).toBeNull();
    const time = screen.getByLabelText('Orario');
    await user.clear(time);
    await user.click(screen.getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Scrivi un orario valido (HH:MM).')).toBeInTheDocument();

    await user.type(time, '05:00');
    await user.click(screen.getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Scrivi un orario valido (HH:MM).')).toBeInTheDocument(); // from the server
    await user.click(screen.getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Programmazione salvata')).toBeInTheDocument();
    expect(body).toEqual({ enabled: true, frequency: 'daily', timeLocal: '05:00', weekday: null });
    expect(await screen.findByText(/Prossimo controllo:/)).toBeInTheDocument();
  });
});
