import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashToken, newToken } from '../../src/server/auth/sessions';
import { createAdmin } from '../../src/server/auth/users';
import { categories, places, sessions } from '../../src/server/db/schema';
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
  it('purges places trashed more than 30 days ago, with their files, and reports the count', async () => {
    const { db } = database;
    const user = await createAdmin(db, uniqueName('maint'));
    const [sub] = await db.select({ id: categories.id }).from(categories).where(eq(categories.slug, 'pizzeria'));
    const uploads = await mkdtemp(path.join(tmpdir(), 'spuntino-maint-'));
    try {
      const now = new Date();
      const mk = async (name: string, deletedAt: Date | null) => {
        const [row] = await db
          .insert(places)
          .values({ userId: user.id, categoryId: sub!.id, name, nameNormalized: name, deletedAt })
          .returning({ id: places.id });
        const dir = path.join(uploads, 'places', row!.id);
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, 'a.webp'), 'x');
        return row!.id;
      };
      const old = await mk('old', new Date(+now - 31 * DAY));
      const edge = await mk('recent', new Date(+now - 29 * DAY));
      const active = await mk('active', null);
      const result = await runMaintenance(db, now, uploads);
      expect(result.places).toBeGreaterThanOrEqual(1);
      expect(await db.select().from(places).where(eq(places.id, old))).toEqual([]);
      expect(await db.select().from(places).where(eq(places.id, edge))).toHaveLength(1);
      expect(await db.select().from(places).where(eq(places.id, active))).toHaveLength(1);
      expect(await readdir(path.join(uploads, 'places'))).toEqual(expect.not.arrayContaining([old]));
      expect(await readdir(path.join(uploads, 'places'))).toEqual(expect.arrayContaining([edge, active]));
    } finally {
      await rm(uploads, { recursive: true, force: true });
    }
  });
});
