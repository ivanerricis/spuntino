import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AdminSummary, AdminUserDto, AuditEntryDto, MapSettingsDto } from '@shared/admin';
import type { Me } from '@shared/auth';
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
};
const now = new Date().toISOString();
const user = (over: Partial<AdminUserDto> = {}): AdminUserDto => ({
  id: '01900000-0000-7000-8000-000000000001',
  username: 'giulia',
  role: 'user',
  status: 'active',
  displayName: 'Giulia',
  has2fa: true,
  mustChangePassword: false,
  lastLoginAt: now,
  createdAt: now,
  purgeAfter: null,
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
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'POST')).toBe(false);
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

    await userEvent.click(screen.getByRole('button', { name: 'Disattiva' }));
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
    await userEvent.click(screen.getByRole('button', { name: 'Annulla cancellazione' }));
    expect(await screen.findByRole('button', { name: 'Disattiva' })).toBeInTheDocument();

    // Places load only on request (each view is audited).
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/places'))).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Vedi i luoghi' }));
    expect(await screen.findByText('Da Gino')).toBeInTheDocument();
    expect(screen.getByText('Ottima')).toBeInTheDocument();
    expect(screen.getByText(/Pizzeria · Napoli/)).toBeInTheDocument();
  });

  it('my own account in the list offers no actions', async () => {
    open(`/impostazioni/amministrazione/utenti/${user().id}`, {
      [`GET ${USER_URL}`]: () => json(user({ isSelf: true, role: 'admin' })),
    });
    expect(await screen.findByText(/Questo è il tuo account/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disattiva' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Vedi i luoghi' })).not.toBeInTheDocument();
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
});
