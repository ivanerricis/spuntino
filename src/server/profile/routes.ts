import { Readable } from 'node:stream';
import { and, count, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { deleteAccountRequest } from '@shared/admin';
import { storedPreferences } from '@shared/preferences';
import { avatarRequest, exportQuery, profileRequest, type ProfileDto } from '@shared/profile';
import { scheduleAccountDeletion } from '../admin/accounts';
import { audit } from '../audit/audit';
import { authorize, requireAuth, requireCan } from '../authz/middleware';
import { clearSessionCookie, requestInfo, type AuthDeps } from '../auth/context';
import { categories, places, userPreferences, users } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody, parseQuery } from '../http/validate';
import { processAvatar, processRatingImage } from '../media/images';
import { IMAGE_HEADERS, avatarFile, newFileKey, ratingImageFile, readImage, removeFiles } from '../media/storage';
import { storageLimit, storageUsed } from '../media/quota';
import { replaceUserImage } from '../media/store';
import { readUploadedFile } from '../media/upload';
import { avatarDto } from './avatar';
import { collectExport, exportEntries } from './export';
import { zip } from './zip';

export function createProfileRoutes({ db, config, now, logger }: AuthDeps) {
  const r = new Hono<AppEnv>();
  r.use('*', requireAuth, requireCan('self.profile.manage', now));
  const uid = (c: { get(k: 'auth'): AppEnv['Variables']['auth'] }) => c.get('auth')!.user.id;

  async function profileOf(userId: string): Promise<ProfileDto> {
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    if (!u) throw new ApiException(404, 'not_found');
    const grouped = await db
      .select({ status: places.status, n: count() })
      .from(places)
      .where(and(eq(places.userId, userId), isNull(places.deletedAt)))
      .groupBy(places.status);
    const toVisit = grouped.find((g) => g.status === 'to_visit')?.n ?? 0;
    const visited = grouped.find((g) => g.status === 'visited')?.n ?? 0;
    const [cats] = await db
      .select({ n: count() })
      .from(categories)
      .where(and(eq(categories.ownerId, userId), isNull(categories.archivedAt)));
    return {
      username: u.username,
      role: u.role,
      displayName: u.displayName,
      firstName: u.firstName,
      lastName: u.lastName,
      homeCity: u.homeCity,
      avatar: avatarDto(u.avatarKind, u.avatarKey),
      ratingImage: u.ratingImageKey,
      createdAt: u.createdAt.toISOString(),
      stats: { places: toVisit + visited, toVisit, visited, personalCategories: cats?.n ?? 0 },
      storage: { usedBytes: await storageUsed(db, userId), limitBytes: await storageLimit(db, userId) },
    };
  }

  const log = (c: Parameters<typeof requestInfo>[0], userId: string, keys: string[]) =>
    audit(db, {
      actorId: userId,
      action: 'profile.updated',
      targetType: 'user',
      targetId: userId,
      ipPrefix: requestInfo(c, config).prefix,
      metadata: { keys },
      at: now(),
    });

  /** The photo file the user currently has, if any (to delete once the DB no longer points to it). */
  async function currentPhotoFile(userId: string): Promise<string | null> {
    const [u] = await db
      .select({ kind: users.avatarKind, key: users.avatarKey })
      .from(users)
      .where(eq(users.id, userId));
    return u?.kind === 'photo' && u.key ? avatarFile(config.uploadsDir, userId, u.key) : null;
  }

  r.get('/', async (c) => c.json(await profileOf(uid(c))));

  r.put('/', async (c) => {
    const userId = uid(c);
    const body = await parseBody(c, profileRequest);
    const set: Partial<typeof users.$inferInsert> = {};
    if (body.displayName !== undefined) set.displayName = body.displayName;
    if (body.firstName !== undefined) set.firstName = body.firstName;
    if (body.lastName !== undefined) set.lastName = body.lastName;
    if (body.homeCity !== undefined) set.homeCity = body.homeCity;
    const keys = Object.keys(set);
    if (keys.length > 0) {
      await db.update(users).set(set).where(eq(users.id, userId));
      await log(c, userId, keys);
    }
    return c.json(await profileOf(userId));
  });

  // Read back with GET /api/auth/me, which the app asks anyway.
  r.put('/preferences', async (c) => {
    const app = await parseBody(c, storedPreferences);
    await db
      .insert(userPreferences)
      .values({ userId: uid(c), app })
      .onConflictDoUpdate({ target: userPreferences.userId, set: { app, updatedAt: now() } });
    return c.body(null, 204);
  });

  r.put('/avatar', async (c) => {
    const userId = uid(c);
    const body = await parseBody(c, avatarRequest);
    const old = await currentPhotoFile(userId);
    await db
      .update(users)
      .set(
        body.kind === 'illustration'
          ? { avatarKind: 'illustration', avatarKey: body.key }
          : { avatarKind: 'initials', avatarKey: null },
      )
      .where(eq(users.id, userId));
    if (old) await removeFiles(logger, [old]);
    await log(c, userId, ['avatar']);
    return c.json(await profileOf(userId));
  });

  r.post('/avatar/photo', async (c) => {
    const userId = uid(c);
    const image = await processAvatar(await readUploadedFile(c));
    const key = newFileKey();
    await replaceUserImage(logger, {
      file: avatarFile(config.uploadsDir, userId, key),
      image,
      current: () => currentPhotoFile(userId),
      save: () => db.update(users).set({ avatarKind: 'photo', avatarKey: key }).where(eq(users.id, userId)),
    });
    await log(c, userId, ['avatar']);
    return c.json(await profileOf(userId));
  });

  r.delete('/avatar/photo', async (c) => {
    const userId = uid(c);
    const old = await currentPhotoFile(userId);
    if (old) {
      await db.update(users).set({ avatarKind: 'initials', avatarKey: null }).where(eq(users.id, userId));
      await removeFiles(logger, [old]);
      await log(c, userId, ['avatar']);
    }
    return c.json(await profileOf(userId));
  });

  r.get('/avatar/photo', async (c) => {
    const file = await currentPhotoFile(uid(c));
    const data = file ? await readImage(file) : null;
    if (!data) throw new ApiException(404, 'not_found');
    return c.body(new Uint8Array(data), 200, { ...IMAGE_HEADERS, 'Content-Length': String(data.length) });
  });

  /** The rating image the user currently has, if any. */
  async function currentRatingFile(userId: string): Promise<string | null> {
    const [u] = await db.select({ key: users.ratingImageKey }).from(users).where(eq(users.id, userId));
    return u?.key ? ratingImageFile(config.uploadsDir, userId, u.key) : null;
  }

  r.post('/rating-image', async (c) => {
    const userId = uid(c);
    const image = await processRatingImage(await readUploadedFile(c));
    const key = newFileKey();
    await replaceUserImage(logger, {
      file: ratingImageFile(config.uploadsDir, userId, key),
      image,
      current: () => currentRatingFile(userId),
      save: () => db.update(users).set({ ratingImageKey: key }).where(eq(users.id, userId)),
    });
    await log(c, userId, ['ratingImage']);
    return c.json(await profileOf(userId));
  });

  r.delete('/rating-image', async (c) => {
    const userId = uid(c);
    const old = await currentRatingFile(userId);
    if (old) {
      await db.update(users).set({ ratingImageKey: null }).where(eq(users.id, userId));
      await removeFiles(logger, [old]);
      await log(c, userId, ['ratingImage']);
    }
    return c.json(await profileOf(userId));
  });

  r.get('/rating-image', async (c) => {
    const file = await currentRatingFile(uid(c));
    const data = file ? await readImage(file) : null;
    if (!data) throw new ApiException(404, 'not_found');
    return c.body(new Uint8Array(data), 200, { ...IMAGE_HEADERS, 'Content-Length': String(data.length) });
  });

  /**
   * GET /api/profile/export: everything the user has. As one JSON file, with the photos only listed; with
   * ?format=zip as an archive with that file and every photo and receipt.
   */
  r.get('/export', async (c) => {
    const auth = c.get('auth')!;
    authorize(auth, 'self.data.export', now());
    const { format } = parseQuery(c, exportQuery);
    const userId = uid(c);
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    if (!u) throw new ApiException(404, 'not_found');
    const exported = await collectExport(db, u, now(), format === 'zip' ? config.uploadsDir : null);
    await audit(db, {
      actorId: userId,
      action: 'user.data_exported',
      targetType: 'user',
      targetId: userId,
      ipPrefix: requestInfo(c, config).prefix,
      metadata: { places: exported.data.places.length, format },
      at: now(),
    });
    const fileName = `spuntino-${u.username}-${now().toISOString().slice(0, 10)}`;
    if (format === 'zip') {
      // One photo at a time: the next is read when the browser has taken the previous one.
      const archive = Readable.from(zip(exportEntries(exported, logger), { date: now() }), {
        highWaterMark: 1,
      });
      return new Response(Readable.toWeb(archive) as ReadableStream, {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${fileName}.zip"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    return c.body(JSON.stringify(exported.data, null, 2), 200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fileName}.json"`,
    });
  });

  /**
   * POST /api/profile/delete-account: disables the account now and deletes it after 30 days
   * (an admin can cancel meanwhile). Needs re-authentication and the username typed as confirmation.
   */
  r.post('/delete-account', async (c) => {
    const auth = c.get('auth')!;
    authorize(auth, 'self.account.delete', now());
    const body = await parseBody(c, deleteAccountRequest);
    if (body.username !== auth.user.username) {
      throw new ApiException(400, 'validation', { fields: { username: 'admin.errors.confirm_username' } });
    }
    const t = now();
    const purgeAfter = await scheduleAccountDeletion(db, auth.user.id, t);
    await audit(db, {
      actorId: auth.user.id,
      action: 'user.deletion_requested',
      targetType: 'user',
      targetId: auth.user.id,
      ipPrefix: requestInfo(c, config).prefix,
      metadata: { via: 'self', purgeAfter: purgeAfter.toISOString() },
      at: t,
    });
    clearSessionCookie(c, config);
    return c.json({ purgeAfter: purgeAfter.toISOString() });
  });

  return r;
}
