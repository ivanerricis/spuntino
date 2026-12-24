import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertNotLastAdmin, scheduleAccountDeletion } from '../../src/server/admin/accounts';
import { places, users } from '../../src/server/db/schema';
import { purgeDeletedUsers } from '../../src/server/maintenance';
import { createUser, DAY, getUser, makeTestApp, type TestApp } from './helpers/auth';
import { createPlace, elevate, loginAdmin, loginUser, seededSub } from './helpers/api';
import { setupAuthDatabase, testDatabaseUrl } from './helpers/db';

/** Requests at the same moment. A database of its own: these tests need to know who the only admins are. */
describe.skipIf(!testDatabaseUrl)('admin area: requests at the same moment', { timeout: 30_000 }, () => {
  let database: Awaited<ReturnType<typeof setupAuthDatabase>>;
  let t: TestApp;
  const uploads = path.join(tmpdir(), 'spuntino-admin-races');
  beforeAll(async () => {
    database = await setupAuthDatabase(6, 'admins');
    t = makeTestApp(database.db);
  }, 60_000);
  afterAll(async () => database?.close());
  beforeEach(async () => {
    // Nothing left by the previous test: no admin, no account waiting to be removed.
    await t.db.update(users).set({ role: 'user', status: 'active', purgeAfter: null });
  });

  const activeAdmins = () =>
    t.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, 'admin'), eq(users.status, 'active')));
  /** Runs `first` inside a transaction, starts `second` while it is still open, then commits. */
  async function overlap<T>(
    first: (tx: Parameters<Parameters<TestApp['db']['transaction']>[0]>[0]) => Promise<unknown>,
    second: () => Promise<T>,
  ) {
    let pending!: Promise<T | Error>;
    await t.db.transaction(async (tx) => {
      await first(tx);
      pending = second().catch((err: Error) => err);
      await new Promise((r) => setTimeout(r, 300));
    });
    return pending;
  }

  it('two admins removing each other never leave the server without one', async () => {
    const a = await loginAdmin(t);
    const b = await loginAdmin(t);
    await elevate(a.agent, a.password, a.secret);
    await elevate(b.agent, b.password, b.secret);
    const [ra, rb] = await Promise.all([
      a.agent.patch(`/api/admin/users/${b.id}`, { role: 'user' }),
      b.agent.post(`/api/admin/users/${a.id}/delete`),
    ]);
    expect([ra.status, rb.status]).toContain(200);
    expect(await activeAdmins()).toHaveLength(1);
  });

  it('counts the admins again once the other request is over', async () => {
    const a = await createUser(t.db, { role: 'admin' });
    const b = await createUser(t.db, { role: 'admin' });
    const late = await overlap(
      async (tx) => {
        await assertNotLastAdmin(tx, a.id);
        await tx.update(users).set({ status: 'disabled' }).where(eq(users.id, a.id));
      },
      () => scheduleAccountDeletion(t.db, b.id, t.clock.now()),
    );
    expect(late).toMatchObject({ code: 'last_admin' });
    expect(await activeAdmins()).toEqual([{ id: b.id }]);
  });

  it('the only admin cannot delete their own account', async () => {
    const a = await loginAdmin(t);
    await elevate(a.agent, a.password, a.secret);
    const res = await a.agent.post('/api/profile/delete-account', { username: a.username });
    expect(res.status).toBe(409);
    expect(res.body.error?.code).toBe('last_admin');
  });

  it('a change that arrives during a deletion does not undo it', async () => {
    const admin = await loginAdmin(t);
    await elevate(admin.agent, admin.password, admin.secret);
    const u = await createUser(t.db);
    const res = await overlap(
      (tx) => tx.update(users).set({ status: 'pending_deletion', purgeAfter: t.clock.now() }).where(eq(users.id, u.id)),
      () => admin.agent.patch(`/api/admin/users/${u.id}`, { status: 'disabled' }),
    );
    expect(res).toMatchObject({ status: 409 });
    expect((await getUser(t.db, u.id)).status).toBe('pending_deletion');
  });

  it('a deletion cancelled while the cleanup starts keeps account and places', async () => {
    const u = await loginUser(t);
    await createPlace(u.agent, await seededSub(t, 'pizzeria'));
    await scheduleAccountDeletion(t.db, u.id, t.clock.now());
    const later = new Date(t.clock.now().getTime() + 31 * DAY);
    const purged = await overlap(
      (tx) => tx.update(users).set({ status: 'active', purgeAfter: null }).where(eq(users.id, u.id)),
      () => purgeDeletedUsers(t.db, uploads, later),
    );
    expect(purged).toBe(0);
    expect((await getUser(t.db, u.id)).status).toBe('active');
    expect(await t.db.select().from(places).where(eq(places.userId, u.id))).toHaveLength(1);
  });
});
