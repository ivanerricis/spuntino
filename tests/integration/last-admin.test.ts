import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { elevate, loginAdmin } from './helpers/api';
import { getUser, makeTestApp, type TestApp } from './helpers/auth';
import { testDatabaseUrl } from './helpers/db';

/**
 * "There must always be an active admin", on a throwaway database of its own: the shared test databases are full
 * of admins created by other suites, so "the only admin" cannot be arranged there. Through the API the only way to
 * lose the last admin is deleting your own account: an admin cannot demote, disable or delete themselves from the
 * Users page, and the one acting on someone else is always another active admin.
 */
describe.skipIf(!testDatabaseUrl)('last active admin', () => {
  const dbName = `spuntino_lastadmin_${randomBytes(4).toString('hex')}_test`;
  let database: ReturnType<typeof createDatabase>;
  let t: TestApp;

  beforeAll(async () => {
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE DATABASE "${dbName}"`);
    await admin.end();
    const u = new URL(testDatabaseUrl!);
    u.pathname = `/${dbName}`;
    await runMigrations(u.toString());
    database = createDatabase(u.toString(), { max: 3 });
    t = makeTestApp(database.db);
  }, 60_000);

  afterAll(async () => {
    await database?.close();
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.end();
  });

  // Many Argon2 hashes and verifications: slow when every suite runs at once.
  it(
    'the only active admin cannot delete their own account; with a second admin they can',
    { timeout: 20_000 },
    async () => {
      const first = await loginAdmin(t);
      await elevate(first.agent, first.password, first.secret);
      const refused = await first.agent.post('/api/profile/delete-account', { username: first.username });
      expect(refused.status).toBe(409);
      expect(refused.body.error?.code).toBe('last_admin');
      expect((await getUser(t.db, first.id)).status).toBe('active');

      // A second admin who is disabled does not count.
      const second = await loginAdmin(t);
      await elevate(second.agent, second.password, second.secret);
      await elevate(first.agent, first.password, first.secret);
      expect((await first.agent.patch(`/api/admin/users/${second.id}`, { status: 'disabled' })).status).toBe(200);
      const stillRefused = await first.agent.post('/api/profile/delete-account', { username: first.username });
      expect(stillRefused.body.error?.code).toBe('last_admin');

      expect((await first.agent.patch(`/api/admin/users/${second.id}`, { status: 'active' })).status).toBe(200);
      const ok = await first.agent.post('/api/profile/delete-account', { username: first.username });
      expect(ok.status).toBe(200);
      expect((await getUser(t.db, first.id)).status).toBe('pending_deletion');
    },
  );

  it('an admin cannot demote, disable or delete themselves from the Users page', async () => {
    const a = await loginAdmin(t);
    await elevate(a.agent, a.password, a.secret);
    for (const res of [
      await a.agent.patch(`/api/admin/users/${a.id}`, { role: 'user' }),
      await a.agent.patch(`/api/admin/users/${a.id}`, { status: 'disabled' }),
      await a.agent.post(`/api/admin/users/${a.id}/delete`),
    ]) {
      expect(res.status).toBe(409);
      expect(res.body.error?.code).toBe('self_action');
    }
  });
});
