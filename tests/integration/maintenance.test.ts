import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashToken, newToken } from '../../src/server/auth/sessions';
import { createAdmin } from '../../src/server/auth/users';
import { sessions } from '../../src/server/db/schema';
import { runMaintenance } from '../../src/server/maintenance';
import { setupAuthDatabase, testDatabaseUrl } from './helpers/db';
import { DAY, uniqueName } from './helpers/auth';

describe.skipIf(!testDatabaseUrl)('maintenance', () => {
  let database: Awaited<ReturnType<typeof setupAuthDatabase>>;
  beforeAll(async () => {
    database = await setupAuthDatabase(2);
  });
  afterAll(async () => {
    await database?.close();
  });

  it('removes expired sessions and keeps valid ones', async () => {
    const { db } = database;
    const user = await createAdmin(db, uniqueName('maint'));
    const now = new Date();
    const expired = hashToken(newToken());
    const idleExpired = hashToken(newToken());
    const valid = hashToken(newToken());
    // Only sessions already expired in real time: the auth database is shared with parallel suites.
    await db.insert(sessions).values([
      { id: expired, userId: user.id, idleExpiresAt: new Date(+now + DAY), absoluteExpiresAt: new Date(+now - DAY) },
      {
        id: idleExpired,
        userId: user.id,
        idleExpiresAt: new Date(+now - 1000),
        absoluteExpiresAt: new Date(+now + DAY),
      },
      { id: valid, userId: user.id, idleExpiresAt: new Date(+now + DAY), absoluteExpiresAt: new Date(+now + DAY) },
    ]);
    const result = await runMaintenance(db, now);
    expect(result.sessions).toBeGreaterThanOrEqual(2);
    const left = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, user.id));
    expect(left.map((r) => r.id)).toEqual([valid]);
  });
});
