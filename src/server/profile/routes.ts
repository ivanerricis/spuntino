import { and, count, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { avatarRequest, profileRequest, type ProfileDto } from '@shared/profile';
import { audit } from '../audit/audit';
import { requireAuth, requireCan } from '../authz/middleware';
import { requestInfo, type AuthDeps } from '../auth/context';
import { categories, places, users } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody } from '../http/validate';
import { processAvatar, processRatingImage } from '../media/images';
import {
  IMAGE_HEADERS,
  avatarFile,
  newFileKey,
  ratingImageFile,
  readImage,
  removeFiles,
  writeFileAtomic,
} from '../media/storage';
import { readUploadedFile } from '../media/upload';
import { avatarDto } from './avatar';

export function createProfileRoutes({ db, config, now }: AuthDeps) {
  const r = new Hono<AppEnv>();
  r.use('*', requireAuth, requireCan('self.profile.manage'));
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
    if (old) await removeFiles([old]);
    await log(c, userId, ['avatar']);
    return c.json(await profileOf(userId));
  });

  r.post('/avatar/photo', async (c) => {
    const userId = uid(c);
    const image = await processAvatar(await readUploadedFile(c));
    const key = newFileKey();
    const file = avatarFile(config.uploadsDir, userId, key);
    await writeFileAtomic(file, image);
    let old: string | null;
    try {
      old = await currentPhotoFile(userId);
      await db.update(users).set({ avatarKind: 'photo', avatarKey: key }).where(eq(users.id, userId));
    } catch (err) {
      await removeFiles([file]);
      throw err;
    }
    if (old) await removeFiles([old]);
    await log(c, userId, ['avatar']);
    return c.json(await profileOf(userId));
  });

  r.delete('/avatar/photo', async (c) => {
    const userId = uid(c);
    const old = await currentPhotoFile(userId);
    if (old) {
      await db.update(users).set({ avatarKind: 'initials', avatarKey: null }).where(eq(users.id, userId));
      await removeFiles([old]);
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
    const file = ratingImageFile(config.uploadsDir, userId, key);
    await writeFileAtomic(file, image);
    let old: string | null;
    try {
      old = await currentRatingFile(userId);
      await db.update(users).set({ ratingImageKey: key }).where(eq(users.id, userId));
    } catch (err) {
      await removeFiles([file]);
      throw err;
    }
    if (old) await removeFiles([old]);
    await log(c, userId, ['ratingImage']);
    return c.json(await profileOf(userId));
  });

  r.delete('/rating-image', async (c) => {
    const userId = uid(c);
    const old = await currentRatingFile(userId);
    if (old) {
      await db.update(users).set({ ratingImageKey: null }).where(eq(users.id, userId));
      await removeFiles([old]);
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

  return r;
}
