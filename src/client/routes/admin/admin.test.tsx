import { focusManager, onlineManager } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AdminSummary, AdminUserDto, AuditEntryDto, MapSettingsDto } from '@shared/admin';
import type { Me } from '@shared/auth';
import type { OvertureRegionDto, OvertureStatusDto } from '@shared/overture';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../../app';
import { initI18n } from '../../i18n';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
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
const now = new Date().toISOString();
const user = (over: Partial<AdminUserDto> = {}): AdminUserDto => ({
  id: '01900000-0000-7000-8000-000000000001',
  username: 'giulia',
  role: 'user',
  status: 'active',
  displayName: 'Giulia',
  has2fa: true,
  email: 'giulia@example.com',
  emailVerified: true,
  mustChangePassword: false,
  temporaryPasswordExpired: false,
  lastLoginAt: now,
  createdAt: now,
  purgeAfter: null,
  storageUsedBytes: 0,
  storageLimitMb: null,
  places: 3,
  isSelf: false,
  ...over,
});
const USER_URL = '/api/admin/users/01900000-0000-7000-8000-000000000001';

type Handler = (init?: RequestInit) => Response | Promise<Response>;
function open(path: string, routes: Record<string, Handler>, me: Me = ADMIN) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`;
    const handler = routes[key] ?? (key === 'GET /api/auth/me' ? () => json(me) : undefined);
    return handler ? handler(init) : err(404, 'not_found');
  });
  vi.stubGlobal('fetch', fetchMock);
  window.history.pushState({}, '', path);
  render(<App />);
  return fetchMock;
}
const bodyOf = (fetchMock: ReturnType<typeof open>, key: string) => {
  const call = fetchMock.mock.calls.find(([u, i]) => `${i?.method ?? 'GET'} ${u}` === key);
  return call?.[1]?.body ? JSON.parse(call[1].body as string) : undefined;
};

describe('admin pages', () => {
  it('plain users see a notice instead of the page', async () => {
    open('/impostazioni/amministrazione/utenti', {}, { ...ADMIN, role: 'user' });
    expect(await screen.findByText('Questa sezione è riservata agli amministratori.')).toBeInTheDocument();
  });

  it('settings list the Amministrazione group for admins', async () => {
    open('/impostazioni', {});
    const group = await screen.findByRole('region', { name: 'Amministrazione' });
    expect(within(group).getByRole('link', { name: /Registro attività/ })).toHaveAttribute(
      'href',
      '/impostazioni/amministrazione/registro',
    );
  });

  it('overview shows the numbers', async () => {
    const summary: AdminSummary = {
      users: { active: 7, disabled: 1, pendingDeletion: 0, admins: 2, without2fa: 3 },
      places: { total: 42, visited: 30, trashed: 2 },
      photos: { count: 12, bytes: 2_500_000 },
      failedLogins24h: 4,
      auditEntries: 321,
      lastBackup: { status: 'failed', at: '2026-12-15T02:30:00.000Z' },
      update: { version: '1.2.0', url: 'https://github.example/spuntino/releases/tag/v1.2.0' },
    };
    open('/impostazioni/amministrazione', { 'GET /api/admin/summary': () => json(summary) });
    expect(await screen.findByText('42')).toBeInTheDocument();
    const update = screen.getByRole('region', { name: 'Aggiornamento disponibile' });
    expect(update).toHaveTextContent('È disponibile la versione 1.2.0');
    expect(within(update).getByRole('link', { name: 'Apri gli aggiornamenti' })).toHaveAttribute(
      'href',
      '/impostazioni/amministrazione/aggiornamenti',
    );
    expect(within(update).getByRole('link', { name: /Novità/ })).toHaveAttribute(
      'href',
      'https://github.example/spuntino/releases/tag/v1.2.0',
    );
    expect(screen.getByRole('alert')).toHaveTextContent("L'ultimo backup non è riuscito.");
    expect(screen.getByRole('link', { name: 'Apri i backup' })).toHaveAttribute(
      'href',
      '/impostazioni/amministrazione/backup',
    );
    expect(screen.getByText('2 admin · 1 disattivati · 0 in cancellazione')).toBeInTheDocument();
    expect(screen.getByText(/2,5 MB occupati/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Accessi falliti/ })).toHaveAttribute(
      'href',
      '/impostazioni/amministrazione/registro?esito=denied',
    );
  });

  it('creates a user after re-authentication and shows the password once', async () => {
    let first = true;
    const fetchMock = open('/impostazioni/amministrazione/utenti', {
      'GET /api/admin/users': () => json({ items: [user()] }),
      'POST /api/admin/users': () => {
        if (first) {
          first = false;
          return err(403, 'auth.reauth_required');
        }
        return json(
          { user: user({ username: 'nuovo', mustChangePassword: true }), temporaryPassword: 'abcde-fghij-k2m3n-p4q5r' },
          201,
        );
      },
      'POST /api/auth/reauth': () => json(ADMIN),
    });
    expect(await screen.findByText('@giulia')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Nuovo utente' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nuovo utente' });
    // Client-side check first.
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Nome utente' }), 'x');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Crea utente' }));
    expect(fetchMock.mock.calls.some(([u, i]) => u === '/api/admin/users' && i?.method === 'POST')).toBe(false);
    await userEvent.clear(within(dialog).getByRole('textbox', { name: 'Nome utente' }));
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Nome utente' }), 'Nuovo');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Amministratore' }));
    expect(within(dialog).getByText(/devono attivare la 2FA/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Crea utente' }));

    const reauth = await screen.findByRole('dialog', { name: 'Conferma che sei tu' });
    await userEvent.type(within(reauth).getByLabelText('Password'), 'la mia password lunga');
    await userEvent.type(within(reauth).getAllByRole('textbox')[0]!, '123456');
    await userEvent.click(within(reauth).getByRole('button', { name: 'Conferma' }));

    const shown = await screen.findByRole('dialog', { name: 'Password temporanea di nuovo' });
    expect(within(shown).getByTestId('temporary-password')).toHaveTextContent('abcde-fghij-k2m3n-p4q5r');
    expect(bodyOf(fetchMock, 'POST /api/admin/users')).toEqual({ username: 'nuovo', role: 'admin' });
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await userEvent.click(within(shown).getByRole('button', { name: 'Copia' }));
    expect(writeText).toHaveBeenCalledWith('abcde-fghij-k2m3n-p4q5r');
    await userEvent.click(within(shown).getByRole('button', { name: "Fatto, l'ho salvata" }));
    await waitFor(() => expect(screen.queryByTestId('temporary-password')).not.toBeInTheDocument());
  });

  it('shows the server field error for a taken name', async () => {
    open('/impostazioni/amministrazione/utenti', {
      'GET /api/admin/users': () => json({ items: [] }),
      'POST /api/admin/users': () => err(409, 'user_exists', { username: 'admin.errors.username_taken' }),
    });
    expect(await screen.findByText('Nessun utente trovato.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Nuovo utente' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nuovo utente' });
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Nome utente' }), 'giulia');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Crea utente' }));
    expect(await within(dialog).findByText('Nome già usato.')).toBeInTheDocument();
  });

  /** Presses a button, then the same words in the question it asks. */
  const confirmed = async (name: string) => {
    await userEvent.click(await screen.findByRole('button', { name }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name }));
  };

  it('user detail: role, disable and enable ask first, and do nothing on Annulla', async () => {
    let current = user();
    const fetchMock = open(`/impostazioni/amministrazione/utenti/${current.id}`, {
      [`GET ${USER_URL}`]: () => json(current),
      [`PATCH ${USER_URL}`]: (init) =>
        json((current = { ...current, ...(JSON.parse(init!.body as string) as Partial<AdminUserDto>) })),
    });
    const sent = () => fetchMock.mock.calls.filter(([, i]) => i?.method === 'PATCH').length;
    for (const [name, title] of [
      ['Rendi amministratore', 'Rendere giulia amministratore?'],
      ['Rendi utente', 'Togliere a giulia il ruolo di amministratore?'],
      ['Disattiva', "Disattivare l'account di giulia?"],
      ['Riattiva', "Riattivare l'account di giulia?"],
    ] as const) {
      const before = sent();
      await userEvent.click(await screen.findByRole('button', { name }));
      const dialog = await screen.findByRole('alertdialog', { name: title });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Annulla' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
      expect(sent()).toBe(before);
      await confirmed(name);
      await waitFor(() => expect(screen.queryByRole('button', { name })).not.toBeInTheDocument());
      expect(sent()).toBe(before + 1);
    }
  });

  it('user detail: space used, a new limit, a wrong one, no limit', async () => {
    let current = user({ storageUsedBytes: 3_500_000 });
    const fetchMock = open(`/impostazioni/amministrazione/utenti/${current.id}`, {
      [`GET ${USER_URL}`]: () => json(current),
      [`PUT ${USER_URL}/storage-limit`]: (init) => {
        const { limitMb } = JSON.parse(init!.body as string) as { limitMb: number | null };
        return json((current = { ...current, storageLimitMb: limitMb }));
      },
      [`GET ${USER_URL}/places`]: () => json({ user: current, items: [] }),
    });
    expect(await screen.findByText(/Usati 3,5/)).toBeInTheDocument();
    const field = () => screen.getByRole('textbox', { name: 'Limite in MB' });
    const save = () => userEvent.click(screen.getByRole('button', { name: 'Salva il limite' }));
    await userEvent.type(field(), '1,5');
    await save();
    expect(field()).toBeInvalid();
    expect(screen.getByText(/Scrivi un numero intero/)).toBeInTheDocument();
    await userEvent.clear(field());
    await userEvent.type(field(), '500');
    await save();
    expect(await screen.findByText('Limite aggiornato')).toBeInTheDocument();
    expect(bodyOf(fetchMock, `PUT ${USER_URL}/storage-limit`)).toEqual({ limitMb: 500 });
    await waitFor(() => expect(field()).toHaveValue('500'));
    await userEvent.clear(field());
    await save();
    await waitFor(() => expect(current.storageLimitMb).toBeNull());
  });

  it('user detail: disable, reset password, reset 2FA with a reason, delete', async () => {
    let current = user();
    const fetchMock = open(`/impostazioni/amministrazione/utenti/${current.id}`, {
      [`GET ${USER_URL}`]: () => json(current),
      [`PATCH ${USER_URL}`]: () => json((current = { ...current, status: 'disabled' })),
      [`POST ${USER_URL}/reset-password`]: () => json({ user: current, temporaryPassword: 'zzzzz-yyyyy-xxxxx-wwwww' }),
      [`POST ${USER_URL}/reset-2fa`]: () => json((current = { ...current, has2fa: false })),
      [`POST ${USER_URL}/delete`]: () =>
        json(
          (current = {
            ...current,
            status: 'pending_deletion',
            purgeAfter: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          }),
        ),
      [`POST ${USER_URL}/cancel-deletion`]: () => json((current = { ...current, status: 'active', purgeAfter: null })),
      [`GET ${USER_URL}/places`]: () =>
        json({
          user: current,
          items: [
            {
              id: 'p1',
              name: 'Da Gino',
              categoryKey: null,
              categoryName: 'Pizzeria',
              categoryNameEn: null,
              status: 'visited',
              rating: 5,
              city: 'Napoli',
              address: null,
              review: 'Ottima',
              visitedOn: null,
              photos: 2,
              createdAt: now,
            },
          ],
        }),
    });
    expect(await screen.findByRole('heading', { name: 'Giulia', level: 1 })).toBeInTheDocument();

    await confirmed('Disattiva');
    expect(await screen.findByRole('button', { name: 'Riattiva' })).toBeInTheDocument();
    expect(bodyOf(fetchMock, `PATCH ${USER_URL}`)).toEqual({ status: 'disabled' });

    await userEvent.click(screen.getByRole('button', { name: 'Reimposta password' }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Reimposta password' }),
    );
    expect(await screen.findByTestId('temporary-password')).toHaveTextContent('zzzzz-yyyyy-xxxxx-wwwww');
    await userEvent.click(screen.getByRole('button', { name: "Fatto, l'ho salvata" }));

    await userEvent.click(screen.getByRole('button', { name: 'Reimposta 2FA' }));
    const twofa = await screen.findByRole('dialog', { name: 'Reimpostare la 2FA di giulia?' });
    await userEvent.click(within(twofa).getByRole('button', { name: 'Reimposta 2FA' }));
    expect(await within(twofa).findByText('Scrivi almeno 5 caratteri.')).toBeInTheDocument();
    await userEvent.type(within(twofa).getByRole('textbox', { name: 'Motivo' }), 'telefono perso');
    await userEvent.click(within(twofa).getByRole('button', { name: 'Reimposta 2FA' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Reimposta 2FA' })).not.toBeInTheDocument());
    expect(bodyOf(fetchMock, `POST ${USER_URL}/reset-2fa`)).toEqual({ reason: 'telefono perso' });

    await userEvent.click(screen.getByRole('button', { name: 'Elimina account' }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Elimina account' }),
    );
    expect(await screen.findByText(/Cancellato definitivamente il/)).toBeInTheDocument();
    await confirmed('Annulla cancellazione');
    expect(await screen.findByRole('button', { name: 'Disattiva' })).toBeInTheDocument();

    // Places load only on request (each view is audited).
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/places'))).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Vedi i luoghi' }));
    expect(await screen.findByText('Da Gino')).toBeInTheDocument();
    expect(screen.getByText('Ottima')).toBeInTheDocument();
    expect(screen.getByText(/Pizzeria · Napoli/)).toBeInTheDocument();

    // A later change reloads the user, not the places: that would be a new "viewed" entry in the log.
    const placeLoads = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/places')).length;
    const userLoads = () => fetchMock.mock.calls.filter(([u, i]) => u === USER_URL && !i?.method).length;
    const before = userLoads();
    await confirmed('Disattiva');
    expect(await screen.findByRole('button', { name: 'Riattiva' })).toBeInTheDocument();
    await waitFor(() => expect(userLoads()).toBeGreaterThan(before));
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    });
    expect(placeLoads()).toBe(1);
    focusManager.setFocused(undefined);
  });

  it('my own account in the list offers no actions', async () => {
    open(`/impostazioni/amministrazione/utenti/${user().id}`, {
      [`GET ${USER_URL}`]: () => json(user({ isSelf: true, role: 'admin' })),
    });
    expect(await screen.findByText(/Questo è il tuo account/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disattiva' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Vedi i luoghi' })).not.toBeInTheDocument();
  });

  it('the list says when a temporary password has expired', async () => {
    open('/impostazioni/amministrazione/utenti', {
      'GET /api/admin/users': () =>
        json({ items: [user({ mustChangePassword: true, temporaryPasswordExpired: true })] }),
    });
    expect(await screen.findByText('Password temporanea scaduta')).toBeVisible();
    expect(screen.queryByText('Password temporanea', { exact: true })).not.toBeInTheDocument();
  });

  it('activity log: entries, labels, more pages', async () => {
    const entry = (id: string, over: Partial<AuditEntryDto> = {}): AuditEntryDto => ({
      id,
      at: now,
      actor: { id: 'a1', username: 'capo' },
      action: 'user.2fa_reset',
      targetType: 'user',
      targetId: 'u2',
      targetLabel: 'giulia',
      ipPrefix: '10.0.0.0/24',
      result: 'ok',
      metadata: { reason: 'telefono perso', nested: { no: 1 } },
      ...over,
    });
    const fetchMock = open('/impostazioni/amministrazione/registro?esito=denied', {
      'GET /api/admin/audit?result=denied': () =>
        json({
          items: [entry('e1'), entry('e2', { action: 'auth.login', result: 'denied', actor: null, targetLabel: null })],
          nextCursor: 'c1',
        }),
      'GET /api/admin/audit?result=denied&before=c1': () =>
        json({ items: [entry('e3', { action: 'mystery.thing' })], nextCursor: null }),
    });
    const list = await screen.findByRole('list', { name: 'Registro attività' });
    expect(within(list).getByText('2FA reimpostata')).toBeInTheDocument();
    const log = () => list.textContent ?? '';
    expect(log()).toContain('@capo su @giulia');
    expect(within(list).getAllByText('reason: telefono perso')[0]).toBeInTheDocument();
    expect(within(list).getByText('Negato')).toBeInTheDocument();
    expect(log()).toContain('Sistema');
    await userEvent.click(screen.getByRole('button', { name: 'Carica altre' }));
    expect(await within(list).findByText('mystery.thing')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Carica altre' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
  });

  it('maps: validates in place, restores OpenStreetMap and saves', async () => {
    const settings: MapSettingsDto = {
      tileUrl: 'https://tiles.example/{z}/{x}/{y}.png',
      attribution: 'Esempio',
      geocoderUrl: 'https://geo.example',
      suggestUrl: '', // suggestions off: a valid value, not a missing field
      geocodingEnabled: true,
    };
    const fetchMock = open('/impostazioni/amministrazione/mappe', {
      'GET /api/admin/settings/maps': () => json(settings),
      'PUT /api/admin/settings/maps': (init) => json(JSON.parse(init!.body as string)),
    });
    const tiles = await screen.findByRole('textbox', { name: 'Indirizzo delle tessere' });
    await userEvent.clear(tiles);
    await userEvent.type(tiles, 'https://tiles.example/tile.png');
    await userEvent.click(screen.getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Mancano {z}, {x} o {y}.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Servizio di suggerimenti' })).toHaveValue('');
    expect(screen.getByRole('textbox', { name: 'Servizio di suggerimenti' })).not.toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Ripristina OpenStreetMap' }));
    await userEvent.click(screen.getByRole('switch'));
    await userEvent.click(screen.getByRole('button', { name: 'Salva' }));
    await waitFor(() =>
      expect(bodyOf(fetchMock, 'PUT /api/admin/settings/maps')).toEqual({
        tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        attribution: '© OpenStreetMap contributors',
        geocoderUrl: 'https://nominatim.openstreetmap.org',
        suggestUrl: 'https://photon.komoot.io',
        geocodingEnabled: false,
      }),
    );
  });

  describe('overture card', () => {
    const MAPS = {
      tileUrl: 'https://tiles.example/{z}/{x}/{y}.png',
      attribution: 'x',
      geocoderUrl: 'https://geo.example',
      suggestUrl: '',
      geocodingEnabled: true,
    };
    const region = (over: Partial<OvertureRegionDto>): OvertureRegionDto => ({
      code: 'IT-62',
      status: 'ok',
      release: '2026-12-16.0',
      count: 12345,
      importedAt: now,
      errorCode: null,
      ...over,
    });
    const status = (regions: OvertureRegionDto[]): OvertureStatusDto => ({
      regions,
      latestRelease: '2026-12-16.0',
      checkedAt: now,
    });
    const PAGE = '/impostazioni/amministrazione/mappe';
    const base = { 'GET /api/admin/settings/maps': () => json(MAPS) };

    it('shows statuses, venues, data date and the reason of a failure', async () => {
      open(PAGE, {
        ...base,
        'GET /api/admin/overture': () =>
          json(
            status([
              region({}),
              region({ code: 'IT-25', status: 'failed', errorCode: 'checksum', release: null, count: 0 }),
              region({ code: 'IT-52', status: 'pending', release: null, count: 0 }),
            ]),
          ),
      });
      const list = await screen.findByRole('list', { name: 'Stato delle regioni' });
      const [lazio, lombardia, toscana] = within(list).getAllByRole('listitem');
      expect(lazio).toHaveTextContent('Lazio');
      expect(lazio).toHaveTextContent('Aggiornata');
      expect(lazio).toHaveTextContent('12.345 locali');
      expect(lazio).toHaveTextContent('16 dicembre 2026');
      expect(lombardia).toHaveTextContent('Non riuscita');
      expect(lombardia).toHaveTextContent('Il file scaricato è danneggiato.');
      expect(toscana).toHaveTextContent('In attesa');
      expect(screen.getByRole('checkbox', { name: 'Lazio' })).toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Veneto' })).not.toBeChecked();
      expect(screen.getByText(/Overture Maps Foundation/)).toBeInTheDocument();
      const card = within(screen.getByRole('region', { name: 'Locali in più' }));
      expect(card.getByRole('status')).toHaveTextContent('Sto scaricando 1 regione');
    });

    it('saves the picked regions after re-authentication, and refreshes', async () => {
      let first = true;
      let current = status([region({})]);
      const fetchMock = open(PAGE, {
        ...base,
        'GET /api/admin/overture': () => json(current),
        'PUT /api/admin/overture/regions': () => {
          if (first) {
            first = false;
            return err(403, 'auth.reauth_required');
          }
          current = status([region({}), region({ code: 'IT-34', status: 'ok', count: 7 })]);
          return json(current);
        },
        'POST /api/admin/overture/refresh': () => json(current),
        'POST /api/auth/reauth': () => json(ADMIN),
      });
      const card = () => within(screen.getByRole('region', { name: 'Locali in più' }));
      const save = () => card().getByRole('button', { name: 'Salva le regioni' });
      await screen.findByRole('list', { name: 'Stato delle regioni' });
      expect(save()).toBeDisabled();
      await userEvent.click(screen.getByRole('checkbox', { name: 'Veneto' }));
      expect(screen.getByRole('button', { name: 'Aggiorna ora' })).toBeDisabled();
      await userEvent.click(save());
      const reauth = await screen.findByRole('dialog', { name: 'Conferma che sei tu' });
      await userEvent.type(within(reauth).getByLabelText('Password'), 'la mia password lunga');
      await userEvent.type(within(reauth).getAllByRole('textbox')[0]!, '123456');
      await userEvent.click(within(reauth).getByRole('button', { name: 'Conferma' }));
      await waitFor(() =>
        expect(bodyOf(fetchMock, 'PUT /api/admin/overture/regions')).toEqual({ regions: ['IT-62', 'IT-34'] }),
      );
      expect(await screen.findByText('Regioni salvate')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Aggiorna ora' }));
      await waitFor(() =>
        expect(fetchMock.mock.calls.some(([u, i]) => u === '/api/admin/overture/refresh' && i?.method === 'POST')).toBe(
          true,
        ),
      );
      expect(await screen.findByText('Aggiornamento avviato')).toBeInTheDocument();
    });

    it('polls every 3 seconds while a region is busy, then stops', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        let calls = 0;
        const fetchMock = open(PAGE, {
          ...base,
          'GET /api/admin/overture': () =>
            json(status([region(++calls === 1 ? { status: 'importing', release: null, count: 0 } : {})])),
        });
        const hits = () => fetchMock.mock.calls.filter(([u]) => u === '/api/admin/overture').length;
        expect(await screen.findByText('In download')).toBeInTheDocument();
        expect(hits()).toBe(1);
        await vi.advanceTimersByTimeAsync(3100);
        expect(await screen.findByText('Aggiornata')).toBeInTheDocument();
        expect(hits()).toBe(2);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(hits()).toBe(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
