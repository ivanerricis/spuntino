import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { focusManager } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { Me } from '@shared/auth';
import type { BackupDestinationDto, BackupOverview, BackupRunDto } from '@shared/backup';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../../app';
import { initI18n } from '../../i18n';
import { stopRestoreWatch } from '../../lib/restore-watch';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
  // Toasts live outside the rendered tree: clear them so they don't leak into the next test.
  act(() => void toast.dismiss());
  stopRestoreWatch();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

const RUN_OK: BackupRunDto = {
  id: '01900000-0000-7000-8000-0000000000b1',
  trigger: 'scheduled',
  status: 'success',
  startedAt: '2026-12-14T02:30:00.000Z',
  finishedAt: '2026-12-14T02:30:20.000Z',
  fileName: 'spuntino-20261214-033000-scheduled.tar.age',
  sizeBytes: 3_400_000,
  appVersion: '0.5.0',
  errorCode: null,
  local: true,
  copies: [],
  available: true,
};
const RUN_FAILED: BackupRunDto = {
  ...RUN_OK,
  id: '01900000-0000-7000-8000-0000000000b2',
  trigger: 'manual',
  status: 'failed',
  startedAt: '2026-12-15T10:00:00.000Z',
  fileName: null,
  sizeBytes: null,
  errorCode: 'disk_full',
  local: false,
  available: false,
};
const overview = (over: Partial<BackupOverview> = {}): BackupOverview => ({
  settings: { enabled: true, frequency: 'daily', timeLocal: '03:30', weekday: null, keepLast: 14 },
  nextRunAt: '2026-12-16T02:30:00.000Z',
  timeZone: 'Europe/Rome',
  destination: { path: '/var/backups/spuntino', freeBytes: 12_000_000_000, low: false },
  destinations: [],
  running: false,
  runs: [RUN_FAILED, RUN_OK],
  restoreTest: null,
  ...over,
});

type Handler = (init?: RequestInit) => Response | Promise<Response>;
function open(routes: Record<string, Handler>) {
  let me: Me | null = ADMIN;
  let meDown = () => false;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`;
    if (key === 'GET /api/auth/me') {
      if (meDown()) return err(503, 'maintenance');
      return me ? json(me) : err(401, 'auth.unauthenticated');
    }
    const handler = routes[key];
    return handler ? handler(init) : err(404, 'not_found');
  });
  vi.stubGlobal('fetch', fetchMock);
  window.history.pushState({}, '', '/impostazioni/amministrazione/backup');
  render(<App />);
  return {
    fetchMock,
    signOut: () => {
      me = null;
    },
    meDuringMaintenance: (down: () => boolean) => {
      meDown = down;
    },
  };
}
const bodyOf = (fetchMock: ReturnType<typeof open>['fetchMock'], key: string) => {
  const call = fetchMock.mock.calls.find(([u, i]) => `${i?.method ?? 'GET'} ${u}` === key);
  return call?.[1]?.body ? JSON.parse(call[1].body as string) : undefined;
};
const reauth = async (user: ReturnType<typeof userEvent.setup>) => {
  const dialog = await screen.findByRole('dialog', { name: /Conferma/ });
  await user.type(within(dialog).getByLabelText(/Password/), 'segreta');
  await user.type(within(dialog).getByLabelText(/Codice/), '123456');
};

describe('backup page', () => {
  it('shows the folder, the schedule and the history with failures explained', async () => {
    open({ 'GET /api/admin/backups': () => json(overview()) });
    expect(await screen.findByText('/var/backups/spuntino')).toBeInTheDocument();
    expect(screen.getByText(/Spazio libero: 12 GB/)).toBeInTheDocument();
    expect(screen.getByText(/APP_SECRET_KEY/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /Backup automatici/ })).toBeChecked();
    expect(screen.getByLabelText(/Orario/)).toHaveValue('03:30');
    expect(screen.getByText(/Ora del server \(Europe\/Rome\)/)).toBeInTheDocument();
    expect(screen.getByText(/Prossimo backup:/)).toBeInTheDocument();
    const history = screen.getByRole('list', { name: 'Cronologia' });
    const items = within(history).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText('Non riuscito')).toBeInTheDocument();
    expect(within(items[0]!).getByText('spazio su disco esaurito')).toBeInTheDocument();
    expect(within(items[0]!).queryByRole('button')).toBeNull();
    expect(within(items[1]!).getByText('Automatico')).toBeInTheDocument();
    expect(within(items[1]!).getByRole('button', { name: /Scarica il backup/ })).toBeInTheDocument();
  });

  it('runs a backup after re-authentication', async () => {
    const user = userEvent.setup();
    let first = true;
    let running = false;
    const { fetchMock } = open({
      'GET /api/admin/backups': () => json(overview({ running })),
      'POST /api/admin/backups/run': () => {
        if (first) {
          first = false;
          return err(403, 'auth.reauth_required');
        }
        running = true;
        return json({ runId: 'r1' }, 202);
      },
      'POST /api/auth/reauth': () => json(ADMIN),
    });
    await user.click(await screen.findByRole('button', { name: 'Esegui backup ora' }));
    await reauth(user);
    expect(await screen.findByText('Backup avviato.')).toBeInTheDocument();
    expect(await screen.findByText('Backup in corso…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Esegui backup ora' })).toBeDisabled();
    expect(
      fetchMock.mock.calls.filter(([u, i]) => u === '/api/admin/backups/run' && i?.method === 'POST'),
    ).toHaveLength(2);
  });

  const NAS: BackupDestinationDto = {
    id: 'd1',
    name: 'NAS',
    kind: 'smb',
    enabled: true,
    lastTestAt: null,
    lastTestOk: null,
    lastTestError: null,
    host: 'nas.test',
    share: 'x',
    path: '',
    domain: '',
    username: 'u',
    passwordSet: true,
  };
  const copy = (status: 'failed' | 'waiting'): BackupRunDto => ({
    ...RUN_OK,
    copies: [
      {
        destinationId: 'd1',
        destinationName: 'NAS',
        status,
        errorCode: status === 'failed' ? 'network' : null,
      },
    ],
  });
  it('makes a failed copy again, but not towards a destination that is off', async () => {
    const user = userEvent.setup();
    const off = { ...NAS, id: 'd2', name: 'NAS spento', enabled: false };
    const other: BackupRunDto = {
      ...RUN_OK,
      id: '01900000-0000-7000-8000-0000000000b3',
      copies: [{ destinationId: 'd2', destinationName: 'NAS spento', status: 'failed', errorCode: 'network' }],
    };
    let current = overview({ destinations: [NAS, off], runs: [other, copy('failed')] });
    const { fetchMock } = open({
      'GET /api/admin/backups': () => json(current),
      [`POST /api/admin/backups/${RUN_OK.id}/copies`]: () => {
        current = overview({ destinations: [NAS, off], runs: [other, copy('waiting')] });
        return json({}, 202);
      },
    });
    // Only one: getByRole would refuse two.
    await user.click(await screen.findByRole('button', { name: /Riprova le copie del backup/ }));
    expect(await screen.findByText('Copia avviata.')).toBeInTheDocument();
    expect(await screen.findByText('Copia su NAS in attesa')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Riprova le copie/ })).toBeNull();
    expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/copies'))).toHaveLength(1);
  });
  it('tests a restore and says how it went; warns when the disk is too full', async () => {
    const user = userEvent.setup();
    const at = '2026-12-16T10:00:00.000Z';
    let current = overview({
      destination: { path: '/var/backups/spuntino', freeBytes: 1000, low: true },
      restoreTest: { runId: RUN_OK.id, status: 'failed', errorCode: 'checksum', at },
    });
    open({
      'GET /api/admin/backups': () => json(current),
      [`POST /api/admin/backups/${RUN_OK.id}/restore-test`]: () => {
        current = overview({ restoreTest: { runId: RUN_OK.id, status: 'success', errorCode: null, at } });
        return json({}, 202);
      },
    });
    expect(await screen.findByText(/Spazio insufficiente/)).toBeInTheDocument();
    expect(screen.getByText('Prova di ripristino non riuscita: il file è stato modificato')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Prova il ripristino del backup/ }));
    expect(await screen.findByText(/Prova di ripristino riuscita/)).toBeInTheDocument();
    expect(screen.queryByText(/Spazio insufficiente/)).toBeNull();
  });
  it('a restore test the server refuses is explained', async () => {
    const user = userEvent.setup();
    open({
      'GET /api/admin/backups': () => json(overview()),
      [`POST /api/admin/backups/${RUN_OK.id}/restore-test`]: () => err(409, 'backup_busy'),
    });
    await user.click(await screen.findByRole('button', { name: /Prova il ripristino del backup/ }));
    expect(await screen.findByText(/già in corso/)).toBeInTheDocument();
  });
  it('validates and saves a weekly schedule', async () => {
    const user = userEvent.setup();
    const { fetchMock } = open({
      'GET /api/admin/backups': () => json(overview()),
      'PUT /api/admin/backups/settings': () =>
        json(
          overview({ settings: { enabled: true, frequency: 'weekly', timeLocal: '04:15', weekday: 1, keepLast: 7 } }),
        ),
    });
    await user.click(await screen.findByRole('combobox', { name: 'Frequenza' }));
    await user.click(await screen.findByRole('option', { name: 'Ogni settimana' }));
    expect(screen.getByRole('combobox', { name: 'Giorno' })).toHaveTextContent(/lunedì/i);
    const keep = screen.getByLabelText(/Backup da tenere/);
    await user.clear(keep);
    await user.type(keep, '0');
    await user.click(screen.getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Da 1 a 365.')).toBeInTheDocument();
    await user.clear(keep);
    await user.type(keep, '7');
    const time = screen.getByLabelText(/Orario/);
    await user.clear(time);
    await user.type(time, '04:15');
    await user.click(screen.getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Pianificazione salvata.')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'PUT /api/admin/backups/settings')).toEqual({
      enabled: true,
      frequency: 'weekly',
      timeLocal: '04:15',
      weekday: 1,
      keepLast: 7,
    });
  });

  it('downloads through the browser after the server checks the re-authentication', async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    open({
      'GET /api/admin/backups': () => json(overview()),
      [`POST /api/admin/backups/${RUN_OK.id}/download`]: () => json({ url: `/api/admin/backups/${RUN_OK.id}/file` }),
    });
    await user.click(await screen.findByRole('button', { name: /Scarica il backup/ }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect((click.mock.contexts[0] as HTMLAnchorElement).getAttribute('href')).toBe(
      `/api/admin/backups/${RUN_OK.id}/file`,
    );
  });

  it('restores only after typing the word, survives the 503s while waiting, then shows the sign-in', async () => {
    const user = userEvent.setup();
    // As on the server: once the restore starts every API route but /api/maintenance/* answers 503.
    let maintenance = false;
    let polls = 0;
    const ctl = open({
      'GET /api/admin/backups': () => (maintenance ? err(503, 'maintenance') : json(overview())),
      [`POST /api/admin/backups/${RUN_OK.id}/restore`]: () => {
        maintenance = true;
        return json({ restoreId: 'rs1' }, 202);
      },
      'GET /api/maintenance/restore/rs1': () => {
        polls += 1;
        if (polls < 3) return json({ status: 'running', errorCode: null, committed: false });
        maintenance = false;
        ctl.signOut();
        return json({ status: 'success', errorCode: null, committed: true });
      },
    });
    ctl.meDuringMaintenance(() => maintenance);
    await user.click(await screen.findByRole('button', { name: /Ripristina il backup/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Ripristinare questo backup?' });
    expect(within(dialog).getByText(/andrà perso/)).toBeInTheDocument();
    expect(within(dialog).getByText(/chi è stato creato dopo non potrà accedere/)).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: 'Ripristina' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Per confermare scrivi RIPRISTINA/), 'RIPRISTINA');
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    expect(await screen.findByRole('dialog', { name: /Ripristino in corso/ })).toBeInTheDocument();
    // Coming back to the tab a minute later refetches everything stale: the 503s must not drop the wait.
    const meCalls = () => ctl.fetchMock.mock.calls.filter(([u]) => u === '/api/auth/me').length;
    const before = meCalls();
    vi.setSystemTime(Date.now() + 60_000);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    // Asked twice (one retry), both 503: the page behind the wait stays, no "server unreachable" screen.
    await waitFor(() => expect(meCalls()).toBe(before + 2), { timeout: 3500 });
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByText(/Non riesco a raggiungere Spuntino/)).toBeNull();
    expect(screen.getByRole('dialog', { name: /Ripristino in corso/ })).toBeInTheDocument();
    expect(
      await screen.findByText('Ripristino completato. Accedi di nuovo.', {}, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Accedi' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /Ripristino in corso/ })).toBeNull();
    expect(bodyOf(ctl.fetchMock, `POST /api/admin/backups/${RUN_OK.id}/restore`)).toEqual({ confirm: 'RIPRISTINA' });
  }, 20_000);

  it('after a failure past the commit, says the database was replaced and signs out', async () => {
    const user = userEvent.setup();
    const ctl = open({
      'GET /api/admin/backups': () => json(overview()),
      [`POST /api/admin/backups/${RUN_OK.id}/restore`]: () => json({ restoreId: 'rs3' }, 202),
      'GET /api/maintenance/restore/rs3': () => {
        ctl.signOut();
        return json({ status: 'failed', errorCode: 'permission', committed: true });
      },
    });
    await user.click(await screen.findByRole('button', { name: /Ripristina il backup/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Ripristinare questo backup?' });
    await user.type(within(dialog).getByLabelText(/Per confermare/), 'RIPRISTINA');
    await user.click(within(dialog).getByRole('button', { name: 'Ripristina' }));
    expect(await screen.findByText(/Il database è stato ripristinato, ma un passaggio successivo/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Accedi' })).toBeInTheDocument();
  });

  it('reports a failed restore and keeps the admin signed in', async () => {
    const user = userEvent.setup();
    open({
      'GET /api/admin/backups': () => json(overview()),
      [`POST /api/admin/backups/${RUN_OK.id}/restore`]: () => json({ restoreId: 'rs2' }, 202),
      'GET /api/maintenance/restore/rs2': () => json({ status: 'failed', errorCode: 'schema_newer', committed: false }),
    });
    await user.click(await screen.findByRole('button', { name: /Ripristina il backup/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Ripristinare questo backup?' });
    await user.type(within(dialog).getByLabelText(/Per confermare/), 'RIPRISTINA');
    await user.click(within(dialog).getByRole('button', { name: 'Ripristina' }));
    expect(
      await screen.findByText(/Ripristino non riuscito: il backup viene da una versione più recente dell’app/),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Ripristino in corso/ })).toBeNull());
    expect(screen.getByRole('heading', { name: 'Backup', level: 1 })).toBeInTheDocument();
  });
});

describe('backup page: outcomes and errors', () => {
  const RUN_NEW: BackupRunDto = { ...RUN_OK, id: 'r1', trigger: 'manual', startedAt: '2026-12-16T10:00:00.000Z' };

  it.each([
    ['success', [], 'Backup completato.'],
    [
      'success',
      [{ destinationId: 'd1', destinationName: 'NAS casa', status: 'failed' as const, errorCode: 'network' as const }],
      'Backup completato, ma la copia su NAS casa non è riuscita.',
    ],
    ['failed', [], 'Backup non riuscito: spazio su disco esaurito'],
  ] as const)('announces the end of a backup started here (%s, %j)', async (status, copies, message) => {
    const user = userEvent.setup();
    let started = false;
    open({
      'GET /api/admin/backups': () =>
        json(
          overview({
            runs: started
              ? [{ ...RUN_NEW, status, copies: [...copies], errorCode: status === 'failed' ? 'disk_full' : null }]
              : [RUN_OK],
          }),
        ),
      'POST /api/admin/backups/run': () => {
        started = true;
        return json({ runId: 'r1' }, 202);
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Esegui backup ora' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('cancelling the re-authentication shows no error; other failures do', async () => {
    const user = userEvent.setup();
    let reauthFirst = true;
    open({
      'GET /api/admin/backups': () => json(overview()),
      'POST /api/admin/backups/run': () => {
        if (reauthFirst) {
          reauthFirst = false;
          return err(403, 'auth.reauth_required');
        }
        return err(404, 'not_found');
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Esegui backup ora' }));
    const dialog = await screen.findByRole('dialog', { name: /Conferma/ });
    await user.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText(/Non trovato/)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Esegui backup ora' }));
    expect(await screen.findByText('Non trovato: forse è stato eliminato.')).toBeInTheDocument();
  });

  it('shows the error when saving the schedule or preparing a download fails', async () => {
    const user = userEvent.setup();
    open({
      'GET /api/admin/backups': () => json(overview()),
      'PUT /api/admin/backups/settings': () => err(404, 'not_found'),
      [`POST /api/admin/backups/${RUN_OK.id}/download`]: () => err(404, 'not_found'),
    });
    const message = 'Non trovato: forse è stato eliminato.';
    await user.click(await screen.findByRole('button', { name: 'Salva' }));
    // Toasts may be announced more than once (visible toast and live region): count, don't expect one.
    const afterSave = (await screen.findAllByText(message)).length;
    await user.click(screen.getByRole('button', { name: /Scarica il backup/ }));
    await waitFor(() => expect(screen.getAllByText(message).length).toBeGreaterThan(afterSave));
  });

  it('turning automatic backups off saves the switch, and the next run line goes away', async () => {
    const user = userEvent.setup();
    let enabled = true;
    const { fetchMock } = open({
      'GET /api/admin/backups': () =>
        json(
          overview({ settings: { ...overview().settings, enabled }, nextRunAt: enabled ? overview().nextRunAt : null }),
        ),
      'PUT /api/admin/backups/settings': (init) => {
        enabled = (JSON.parse(String(init?.body)) as { enabled: boolean }).enabled;
        return json(overview({ settings: { ...overview().settings, enabled }, nextRunAt: null }));
      },
    });
    await user.click(await screen.findByRole('switch', { name: /Backup automatici/ }));
    await user.click(screen.getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Pianificazione salvata.')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'PUT /api/admin/backups/settings')).toMatchObject({ enabled: false });
    expect(screen.queryByText(/Prossimo backup:/)).toBeNull();
  });

  it('the restore asks for the exact word, shows the server refusing it, and starts clean after Annulla', async () => {
    const user = userEvent.setup();
    open({
      'GET /api/admin/backups': () => json(overview()),
      [`POST /api/admin/backups/${RUN_OK.id}/restore`]: () =>
        err(400, 'validation', { confirm: 'admin.errors.confirm_word' }),
    });
    await user.click(await screen.findByRole('button', { name: /Ripristina il backup/ }));
    let dialog = await screen.findByRole('dialog', { name: 'Ripristinare questo backup?' });
    const word = within(dialog).getByLabelText(/Per confermare/);
    await user.type(word, 'ripristina');
    expect(within(dialog).getByRole('button', { name: 'Ripristina' })).toBeDisabled();

    await user.clear(word);
    await user.type(word, 'RIPRISTINA');
    await user.click(within(dialog).getByRole('button', { name: 'Ripristina' }));
    expect(await within(dialog).findByText('Scrivi RIPRISTINA in maiuscolo.')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: /Ripristina il backup/ }));
    dialog = await screen.findByRole('dialog', { name: 'Ripristinare questo backup?' });
    expect(within(dialog).getByLabelText(/Per confermare/)).toHaveValue('');
    expect(within(dialog).queryByText('Scrivi RIPRISTINA in maiuscolo.')).toBeNull();
  });
});

describe('NAS destinations', () => {
  const NAS: BackupDestinationDto = {
    id: '01900000-0000-7000-8000-0000000000d1',
    name: 'NAS casa',
    kind: 'smb',
    host: 'nas.local',
    share: 'backup',
    path: 'spuntino',
    domain: '',
    username: 'spuntino',
    passwordSet: true,
    enabled: true,
    lastTestAt: '2026-12-15T09:00:00.000Z',
    lastTestOk: false,
    lastTestError: 'smb_auth',
  };

  it('lists the NAS with its path, the last test and the copies in the history', async () => {
    open({
      'GET /api/admin/backups': () =>
        json(
          overview({
            destinations: [NAS],
            runs: [
              {
                ...RUN_OK,
                local: false,
                copies: [{ destinationId: NAS.id, destinationName: 'NAS casa', status: 'success', errorCode: null }],
              },
              {
                ...RUN_OK,
                id: '01900000-0000-7000-8000-0000000000b3',
                copies: [
                  { destinationId: NAS.id, destinationName: 'NAS casa', status: 'failed', errorCode: 'network' },
                ],
              },
            ],
          }),
        ),
    });
    const list = await screen.findByRole('list', { name: 'Destinazioni configurate' });
    expect(within(list).getByText('\\\\nas.local\\backup\\spuntino')).toBeInTheDocument();
    expect(
      within(list).getByText(/Ultima prova non riuscita .*utente o password del NAS non accettati/),
    ).toBeInTheDocument();
    expect(screen.getByText('Solo nelle copie')).toBeInTheDocument();
    expect(screen.getByText('Copiato su NAS casa')).toBeInTheDocument();
    expect(screen.getByText(/Copia su NAS casa non riuscita: la destinazione non risponde/)).toBeInTheDocument();
  });

  it('adds a NAS: checks the fields, tests the connection, then saves', async () => {
    const user = userEvent.setup();
    let saved: BackupDestinationDto[] = [];
    const { fetchMock } = open({
      'GET /api/admin/backups': () => json(overview({ destinations: saved })),
      'POST /api/admin/backups/destinations/test': () => json({ ok: true, errorCode: null }),
      'POST /api/admin/backups/destinations': () => {
        saved = [{ ...NAS, lastTestAt: null, lastTestOk: null, lastTestError: null }];
        return json(saved[0], 201);
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Aggiungi una destinazione' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nuova destinazione' });
    await user.type(within(dialog).getByLabelText(/^Nome/), 'NAS casa');
    await user.type(within(dialog).getByLabelText(/^Server/), 'nas.local');
    await user.type(within(dialog).getByLabelText(/^Cartella condivisa/), 'back/up');
    await user.type(within(dialog).getByLabelText(/^Percorso/), 'spuntino; !ls');
    await user.type(within(dialog).getByLabelText(/^Utente/), 'spuntino');
    await user.click(within(dialog).getByRole('button', { name: 'Salva' }));
    expect(await within(dialog).findByText(/senza barre/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Cartelle separate da \//)).toBeInTheDocument();
    expect(within(dialog).getByText(/Scrivi la password/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/admin/backups/destinations')).toBe(false);

    const share = within(dialog).getByLabelText(/^Cartella condivisa/);
    await user.clear(share);
    await user.type(share, 'backup');
    const path = within(dialog).getByLabelText(/^Percorso/);
    await user.clear(path);
    await user.type(path, '/spuntino/');
    await user.type(within(dialog).getByLabelText(/^Password/), 'segreta nas');
    await user.click(within(dialog).getByRole('button', { name: 'Prova la connessione' }));
    expect(await within(dialog).findByText(/Connessione riuscita/)).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST /api/admin/backups/destinations/test')).toMatchObject({
      kind: 'smb',
      destinationId: null,
      share: 'backup',
      path: 'spuntino',
      password: 'segreta nas',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Destinazione salvata.')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST /api/admin/backups/destinations')).toEqual({
      kind: 'smb',
      name: 'NAS casa',
      enabled: true,
      host: 'nas.local',
      share: 'backup',
      path: 'spuntino',
      domain: '',
      username: 'spuntino',
      password: 'segreta nas',
    });
    expect(await screen.findByText('\\\\nas.local\\backup\\spuntino')).toBeInTheDocument();
  });

  it('edits without retyping the password, and shows the server asking for it again', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const { fetchMock } = open({
      'GET /api/admin/backups': () => json(overview({ destinations: [NAS] })),
      [`PUT /api/admin/backups/destinations/${NAS.id}`]: () => {
        calls += 1;
        return calls === 1 ? err(400, 'validation', { password: 'admin.errors.smb_password_again' }) : json(NAS);
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Modifica NAS casa' }));
    const dialog = await screen.findByRole('dialog', { name: 'Modifica il NAS' });
    // The kind of an existing destination cannot change.
    expect(within(dialog).queryByRole('radio')).toBeNull();
    expect(within(dialog).getByLabelText(/^Password/)).toHaveValue('');
    expect(within(dialog).getByText('Lascia vuoto per tenere quella salvata.')).toBeInTheDocument();
    const host = within(dialog).getByLabelText(/^Server/);
    await user.clear(host);
    await user.type(host, 'nuovo-nas.local');
    await user.click(within(dialog).getByRole('button', { name: 'Salva' }));
    expect(await within(dialog).findByText(/scrivi di nuovo la password/)).toBeInTheDocument();
    expect(bodyOf(fetchMock, `PUT /api/admin/backups/destinations/${NAS.id}`)).toMatchObject({
      host: 'nuovo-nas.local',
      password: null,
    });
  });

  it('deletes a NAS after confirmation', async () => {
    const user = userEvent.setup();
    let list = [NAS];
    open({
      'GET /api/admin/backups': () => json(overview({ destinations: list })),
      [`DELETE /api/admin/backups/destinations/${NAS.id}`]: () => {
        list = [];
        return new Response(null, { status: 204 });
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Elimina NAS casa' }));
    const dialog = await screen.findByRole('dialog', { name: 'Eliminare NAS casa?' });
    expect(within(dialog).getByText(/Le copie già fatte restano/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Elimina' }));
    expect(await screen.findByText('Destinazione eliminata.')).toBeInTheDocument();
    expect(await screen.findByText(/Nessuna destinazione/)).toBeInTheDocument();
  });

  it('a refused delete says why and keeps the NAS; Annulla closes the question', async () => {
    const user = userEvent.setup();
    open({
      'GET /api/admin/backups': () => json(overview({ destinations: [NAS] })),
      [`DELETE /api/admin/backups/destinations/${NAS.id}`]: () => err(404, 'not_found'),
    });
    await user.click(await screen.findByRole('button', { name: 'Elimina NAS casa' }));
    const dialog = await screen.findByRole('dialog', { name: 'Eliminare NAS casa?' });
    await user.click(within(dialog).getByRole('button', { name: 'Elimina' }));
    expect(await screen.findByText('Non trovato: forse è stato eliminato.')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Elimina NAS casa' })).toBeInTheDocument();
  });
});

describe('cloud destinations', () => {
  const CLOUD: BackupDestinationDto = {
    id: '01900000-0000-7000-8000-0000000000d2',
    name: 'Drive di casa',
    kind: 'cloud',
    backend: 'drive',
    provider: null,
    path: 'spuntino-backup',
    configSet: true,
    enabled: true,
    lastTestAt: null,
    lastTestOk: null,
    lastTestError: null,
  };
  const DRIVE = '[mio]\ntype = drive\nscope = drive.file\ntoken = {"access_token":"x"}';
  const R2 = '[r2]\ntype = s3\nprovider = Cloudflare\naccess_key_id = a\nsecret_access_key = b';

  async function openNew(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Aggiungi una destinazione' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nuova destinazione' });
    await user.click(within(dialog).getByRole('radio', { name: 'Cloud' }));
    return dialog;
  }
  /** Pasted, as the user does it ("[" and "{" are special to user.type). */
  async function paste(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, value: string) {
    await user.clear(field);
    await user.click(field);
    await user.paste(value);
  }

  it('shows one line per backend in the list', async () => {
    open({
      'GET /api/admin/backups': () =>
        json(
          overview({
            destinations: [
              CLOUD,
              { ...CLOUD, id: 'd3', name: 'R2', backend: 's3', provider: 'Cloudflare', path: 'secchio/server' },
              { ...CLOUD, id: 'd4', name: 'MinIO', backend: 's3', provider: 'Minio', path: 'prove' },
              { ...CLOUD, id: 'd5', name: 'Uno', backend: 'onedrive' },
              { ...CLOUD, id: 'd6', name: 'Due', backend: 'dropbox' },
            ],
          }),
        ),
    });
    const list = await screen.findByRole('list', { name: 'Destinazioni configurate' });
    const lines = within(list)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(lines[0]).toContain('Google Drive · spuntino-backup');
    expect(lines[1]).toContain('Cloudflare R2 · secchio/server');
    expect(lines[2]).toContain('S3 · Minio · prove');
    expect(lines[3]).toContain('OneDrive · spuntino-backup');
    expect(lines[4]).toContain('Dropbox · spuntino-backup');
  });

  it('recognises the pasted service and refuses other backends before calling the server', async () => {
    const user = userEvent.setup();
    const { fetchMock } = open({ 'GET /api/admin/backups': () => json(overview()) });
    const dialog = await openNew(user);
    const config = within(dialog).getByLabelText(/^Configurazione di rclone/);
    expect(within(dialog).getByRole('link', { name: /Guida/ })).toHaveAttribute(
      'href',
      'https://ivanerricis.github.io/spuntino/admin/cloud',
    );
    await paste(user, config, DRIVE);
    expect(within(dialog).getByText('Servizio: Google Drive')).toBeInTheDocument();
    await paste(user, config, R2);
    expect(within(dialog).getByText('Servizio: S3 · Cloudflare R2')).toBeInTheDocument();
    expect(within(dialog).getByText(/Bucket e cartella/)).toBeInTheDocument();
    await paste(user, config, '[x]\ntype = local');
    expect(within(dialog).getByText(/Sono accettati solo Google Drive/)).toBeInTheDocument();
    expect(config).toHaveAttribute('aria-invalid', 'true');
    await user.type(within(dialog).getByLabelText(/^Nome/), 'Disco');
    await user.type(within(dialog).getByLabelText(/^Cartella/), 'a;b');
    await user.click(within(dialog).getByRole('button', { name: 'Salva' }));
    expect(within(dialog).getByText('Cartella: lettere, numeri, spazi e . _ -')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/admin/backups/destinations')).toBe(false);
  });

  it('does not report a mistake while the configuration is being typed, only when the field is left', async () => {
    const user = userEvent.setup();
    open({ 'GET /api/admin/backups': () => json(overview()) });
    const dialog = await openNew(user);
    const config = within(dialog).getByLabelText(/^Configurazione di rclone/);
    await user.type(config, 'type');
    expect(within(dialog).queryByText(/Configurazione non valida/)).toBeNull();
    await user.tab();
    expect(within(dialog).getByText(/Configurazione non valida/)).toBeInTheDocument();
  });

  it('asks for the configuration of a new one, and switching kind clears the errors', async () => {
    const user = userEvent.setup();
    const { fetchMock } = open({ 'GET /api/admin/backups': () => json(overview()) });
    const dialog = await openNew(user);
    await user.click(within(dialog).getByRole('button', { name: 'Salva' }));
    expect(within(dialog).getByLabelText(/^Configurazione di rclone/)).toHaveAttribute('aria-invalid', 'true');
    // Focus goes to the first field to fix.
    expect(within(dialog).getByLabelText(/^Nome/)).toHaveFocus();
    await user.click(within(dialog).getByRole('radio', { name: 'NAS' }));
    expect(within(dialog).getByLabelText(/^Nome/)).not.toHaveAttribute('aria-invalid');
    expect(within(dialog).queryByLabelText(/^Configurazione di rclone/)).toBeNull();
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/admin/backups/destinations')).toBe(false);
  });

  it('creates a cloud destination with the pasted text and the normalized folder', async () => {
    const user = userEvent.setup();
    let saved: BackupDestinationDto[] = [];
    const { fetchMock } = open({
      'GET /api/admin/backups': () => json(overview({ destinations: saved })),
      'POST /api/admin/backups/destinations': () => {
        saved = [CLOUD];
        return json(CLOUD, 201);
      },
    });
    const dialog = await openNew(user);
    await user.type(within(dialog).getByLabelText(/^Nome/), 'Drive di casa');
    await paste(user, within(dialog).getByLabelText(/^Configurazione di rclone/), DRIVE);
    await user.type(within(dialog).getByLabelText(/^Cartella/), '/spuntino-backup/');
    await user.click(within(dialog).getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Destinazione salvata.')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST /api/admin/backups/destinations')).toEqual({
      kind: 'cloud',
      name: 'Drive di casa',
      enabled: true,
      config: DRIVE,
      path: 'spuntino-backup',
    });
  });

  it('edits keeping the stored configuration, and explains a failed test', async () => {
    const user = userEvent.setup();
    const { fetchMock } = open({
      'GET /api/admin/backups': () => json(overview({ destinations: [CLOUD] })),
      'POST /api/admin/backups/destinations/test': () => json({ ok: false, errorCode: 'cloud_auth' }),
      [`PUT /api/admin/backups/destinations/${CLOUD.id}`]: () => json(CLOUD),
    });
    await user.click(await screen.findByRole('button', { name: 'Modifica Drive di casa' }));
    const dialog = await screen.findByRole('dialog', { name: 'Modifica il cloud' });
    const config = within(dialog).getByLabelText(/^Configurazione di rclone/);
    expect(config).toHaveValue('');
    expect(config).toHaveAttribute('placeholder', 'Salvata: lasciala vuota per non cambiarla');
    await user.click(within(dialog).getByRole('button', { name: 'Prova la connessione' }));
    expect(
      await within(dialog).findByText(/Connessione non riuscita: il servizio ha rifiutato l’accesso/),
    ).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST /api/admin/backups/destinations/test')).toEqual({
      kind: 'cloud',
      destinationId: CLOUD.id,
      config: null,
      path: 'spuntino-backup',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Destinazione salvata.')).toBeInTheDocument();
    expect(bodyOf(fetchMock, `PUT /api/admin/backups/destinations/${CLOUD.id}`)).toMatchObject({
      kind: 'cloud',
      config: null,
    });
  });
});
