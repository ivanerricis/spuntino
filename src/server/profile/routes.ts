import { and, count, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { deleteAccountRequest } from '@shared/admin';
import { avatarRequest, profileRequest, type ProfileDto } from '@shared/profile';
import { fromCents, fromHalves } from '@shared/visits';
import { scheduleAccountDeletion } from '../admin/routes';
import { audit } from '../audit/audit';
import { assertElevated, requireAuth, requireCan } from '../authz/middleware';
import { clearSessionCookie, requestInfo, type AuthDeps } from '../auth/context';
import { can } from '../authz/can';
import { categories, placePhotos, placeVisits, places, userAchievements, userPreferences, users } from '../db/schema';
import { APP_VERSION } from '../version';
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

  /** GET /api/profile/export: everything the user has, as one JSON file (photos listed, files not included). */
  r.get('/export', async (c) => {
    const auth = c.get('auth')!;
    if (!can({ id: auth.user.id, role: auth.user.role }, 'self.data.export'))
      throw new ApiException(403, 'auth.forbidden');
    const userId = uid(c);
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    if (!u) throw new ApiException(404, 'not_found');
    const [prefs] = await db.select().from(userPreferences).where(eq(userPreferences.userId, userId));
    const own = await db.select().from(categories).where(eq(categories.ownerId, userId));
    const all = await db.select().from(places).where(eq(places.userId, userId)).orderBy(places.createdAt);
    const photos = all.length
      ? await db
          .select()
          .from(placePhotos)
          .where(
            inArray(
              placePhotos.placeId,
              all.map((p) => p.id),
            ),
          )
          .orderBy(placePhotos.sortOrder)
      : [];
    const visits = all.length
      ? await db
          .select()
          .from(placeVisits)
          .where(
            inArray(
              placeVisits.placeId,
              all.map((p) => p.id),
            ),
          )
          .orderBy(desc(placeVisits.visitedOn), desc(placeVisits.createdAt))
      : [];
    const used = [...new Set(all.map((p) => p.categoryId))];
    const cats = used.length ? await db.select().from(categories).where(inArray(categories.id, used)) : [];
    const catName = new Map(cats.map((k) => [k.id, k.nameKey ?? k.name]));
    const achievements = await db.select().from(userAchievements).where(eq(userAchievements.userId, userId));
    const iso = (d: Date | null) => d?.toISOString() ?? null;
    const data = {
      format: 'spuntino-export',
      version: 1,
      exportedAt: now().toISOString(),
      app: { name: 'spuntino', version: APP_VERSION },
      account: {
        username: u.username,
        email: u.email,
        emailVerified: u.emailVerifiedAt !== null,
        role: u.role,
        createdAt: iso(u.createdAt),
        displayName: u.displayName,
        firstName: u.firstName,
        lastName: u.lastName,
        homeCity: u.homeCity,
        avatar: u.avatarKind,
      },
      preferences: prefs
        ? {
            theme: prefs.theme,
            accent: prefs.accent,
            accentCustom: prefs.accentCustom,
            textSize: prefs.textSize,
            density: prefs.density,
            reducedMotion: prefs.reducedMotion,
            highContrast: prefs.highContrast,
            font: prefs.font,
            locale: prefs.locale,
          }
        : null,
      personalCategories: own.map((k) => ({
        id: k.id,
        name: k.name,
        icon: k.icon,
        parentId: k.parentId,
        archived: k.archivedAt !== null,
      })),
      places: all.map((p) => ({
        id: p.id,
        name: p.name,
        category: catName.get(p.categoryId) ?? null,
        categoryId: p.categoryId,
        status: p.status,
        rating: p.rating === null ? null : fromHalves(p.rating),
        visitCount: p.visitCount,
        notes: p.notes,
        lastVisitedOn: p.visitedOn,
        visits: visits
          .filter((v) => v.placeId === p.id)
          .map((v) => ({
            visitedOn: v.visitedOn,
            rating: fromHalves(v.rating),
            review: v.review,
            spent: v.spentCents === null ? null : fromCents(v.spentCents),
            currency: v.currency,
            photos: photos
              .filter((ph) => ph.visitId === v.id)
              .map((ph) => ({ width: ph.width, height: ph.height, bytes: ph.sizeBytes })),
            receipt: v.receiptKey ? { width: v.receiptWidth, height: v.receiptHeight, bytes: v.receiptSize } : null,
          })),
        address: p.address,
        city: p.city,
        mapUrl: p.mapUrl,
        coords: p.lat !== null && p.lng !== null ? { lat: p.lat, lng: p.lng } : null,
        inTrash: p.deletedAt !== null,
        createdAt: iso(p.createdAt),
        updatedAt: iso(p.updatedAt),
        photos: photos
          .filter((ph) => ph.placeId === p.id && ph.visitId === null)
          .map((ph) => ({ width: ph.width, height: ph.height, bytes: ph.sizeBytes })),
      })),
      achievements: achievements.map((a) => ({ code: a.code, unlockedAt: iso(a.unlockedAt) })),
    };
    await audit(db, {
      actorId: userId,
      action: 'user.data_exported',
      targetType: 'user',
      targetId: userId,
      ipPrefix: requestInfo(c, config).prefix,
      metadata: { places: all.length },
      at: now(),
    });
    const day = now().toISOString().slice(0, 10);
    return c.body(JSON.stringify(data, null, 2), 200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="spuntino-${u.username}-${day}.json"`,
    });
  });

  /**
   * POST /api/profile/delete-account: disables the account now and deletes it after 30 days
   * (an admin can cancel meanwhile). Needs re-authentication and the username typed as confirmation.
   */
  r.post('/delete-account', async (c) => {
    const auth = c.get('auth')!;
    if (!can({ id: auth.user.id, role: auth.user.role }, 'self.account.delete'))
      throw new ApiException(403, 'auth.forbidden');
    assertElevated(auth, now());
    const body = await parseBody(c, deleteAccountRequest);
    if (body.username !== auth.user.username) {
      throw new ApiException(400, 'validation', { fields: { username: 'admin.errors.confirm_username' } });
    }
    if (auth.user.role === 'admin') {
      const [others] = await db
        .select({ n: count() })
        .from(users)
        .where(and(eq(users.role, 'admin'), eq(users.status, 'active'), ne(users.id, auth.user.id)));
      if (!others?.n) throw new ApiException(409, 'last_admin');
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
