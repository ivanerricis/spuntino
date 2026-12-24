import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { PLACE_PHOTOS_MAX, photoOrderRequest, type PhotoDto } from '@shared/places';
import { requireAuth } from '../authz/middleware';
import type { AuthDeps } from '../auth/context';
import { placePhotos, placeVisits, places } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody, parseQuery } from '../http/validate';
import { idParam, photoDto, photosOf } from '../places/dto';
import { processPhoto } from './images';
import { IMAGE_HEADERS, newFileKey, placePhotoFiles, readImage, removeFiles, writeFileAtomic } from './storage';
import { readUploadedFile } from './upload';

const photoQuery = z.object({ size: z.enum(['thumb', 'full']).default('full') });

/** Mounted at /api: owns /places/:id/photos* and /photos/:photoId. */
export function createPhotoRoutes({ db, config, now, logger }: AuthDeps) {
  const r = new Hono<AppEnv>();
  const userOf = (c: { get(k: 'auth'): AppEnv['Variables']['auth'] }) => c.get('auth')!.user.id;

  async function activePlace(userId: string, id: string) {
    const [row] = await db
      .select({ id: places.id })
      .from(places)
      .where(and(eq(places.id, id), eq(places.userId, userId), isNull(places.deletedAt)));
    if (!row) throw new ApiException(404, 'not_found');
    return row;
  }

  r.post('/places/:id/photos', requireAuth, async (c) => {
    const userId = userOf(c);
    const placeId = idParam(c.req.param('id'));
    await activePlace(userId, placeId);
    const [{ n } = { n: 0 }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(placePhotos)
      .where(and(eq(placePhotos.placeId, placeId), isNull(placePhotos.visitId)));
    if (n >= PLACE_PHOTOS_MAX) throw new ApiException(409, 'photos_limit');

    const processed = await processPhoto(await readUploadedFile(c));
    const key = newFileKey();
    const files = placePhotoFiles(config.uploadsDir, placeId, key);
    await writeFileAtomic(files.full, processed.full);
    await writeFileAtomic(files.thumb, processed.thumb);
    try {
      const inserted = await db.transaction(async (tx) => {
        // The lock serialises concurrent uploads, so the limit cannot be overshot.
        const [locked] = await tx
          .select({ id: places.id })
          .from(places)
          .where(and(eq(places.id, placeId), eq(places.userId, userId), isNull(places.deletedAt)))
          .for('update');
        if (!locked) throw new ApiException(404, 'not_found');
        const [stats] = await tx
          .select({ n: sql<number>`count(*)::int`, next: sql<number>`coalesce(max(${placePhotos.sortOrder}) + 1, 0)` })
          .from(placePhotos)
          .where(and(eq(placePhotos.placeId, placeId), isNull(placePhotos.visitId)));
        if ((stats?.n ?? 0) >= PLACE_PHOTOS_MAX) throw new ApiException(409, 'photos_limit');
        const [photo] = await tx
          .insert(placePhotos)
          .values({
            placeId,
            fileKey: key,
            width: processed.width,
            height: processed.height,
            sizeBytes: processed.full.length,
            sortOrder: stats?.next ?? 0,
          })
          .returning();
        await tx.update(places).set({ updatedAt: now() }).where(eq(places.id, placeId));
        return photo!;
      });
      return c.json<PhotoDto>(photoDto(inserted), 201);
    } catch (err) {
      await removeFiles(logger, [files.full, files.thumb]);
      throw err;
    }
  });

  r.put('/places/:id/photos/order', requireAuth, async (c) => {
    const userId = userOf(c);
    const placeId = idParam(c.req.param('id'));
    await activePlace(userId, placeId);
    const { ids } = await parseBody(c, photoOrderRequest);
    const result = await db.transaction(async (tx) => {
      await tx.select({ id: places.id }).from(places).where(eq(places.id, placeId)).for('update');
      const current = await photosOf(tx, placeId);
      const same = ids.length === current.length && new Set(ids).size === ids.length;
      const known = new Set(current.map((p) => p.id));
      if (!same || !ids.every((id) => known.has(id))) {
        throw new ApiException(400, 'validation', { fields: { ids: 'places.errors.photo_order_invalid' } });
      }
      for (const [i, id] of ids.entries()) {
        await tx.update(placePhotos).set({ sortOrder: i }).where(eq(placePhotos.id, id));
      }
      await tx.update(places).set({ updatedAt: now() }).where(eq(places.id, placeId));
      return photosOf(tx, placeId);
    });
    return c.json<{ photos: PhotoDto[] }>({ photos: result.map(photoDto) });
  });

  r.delete('/places/:id/photos/:photoId', requireAuth, async (c) => {
    const userId = userOf(c);
    const placeId = idParam(c.req.param('id'));
    const photoId = idParam(c.req.param('photoId'));
    await activePlace(userId, placeId);
    const [photo] = await db
      .delete(placePhotos)
      .where(and(eq(placePhotos.id, photoId), eq(placePhotos.placeId, placeId)))
      .returning();
    if (!photo) throw new ApiException(404, 'not_found');
    await db.update(places).set({ updatedAt: now() }).where(eq(places.id, placeId));
    // Files go only after the row is gone.
    const files = placePhotoFiles(config.uploadsDir, placeId, photo.fileKey);
    await removeFiles(logger, [files.full, files.thumb]);
    return c.body(null, 204);
  });

  /** Deletes a photo of a place or of a visit, whichever it is. */
  r.delete('/photos/:photoId', requireAuth, async (c) => {
    const userId = userOf(c);
    const photoId = idParam(c.req.param('photoId'));
    const [owned] = await db
      .select({ placeId: placePhotos.placeId })
      .from(placePhotos)
      .innerJoin(places, eq(places.id, placePhotos.placeId))
      .where(and(eq(placePhotos.id, photoId), eq(places.userId, userId), isNull(places.deletedAt)));
    if (!owned) throw new ApiException(404, 'not_found');
    const [photo] = await db.delete(placePhotos).where(eq(placePhotos.id, photoId)).returning();
    if (!photo) throw new ApiException(404, 'not_found');
    const t = now();
    if (photo.visitId) await db.update(placeVisits).set({ updatedAt: t }).where(eq(placeVisits.id, photo.visitId));
    await db.update(places).set({ updatedAt: t }).where(eq(places.id, photo.placeId));
    const files = placePhotoFiles(config.uploadsDir, photo.placeId, photo.fileKey);
    await removeFiles(logger, [files.full, files.thumb]);
    return c.body(null, 204);
  });

  r.get('/photos/:photoId', requireAuth, async (c) => {
    const userId = userOf(c);
    const photoId = idParam(c.req.param('photoId'));
    const { size } = parseQuery(c, photoQuery);
    // Ownership goes through the place; trashed places still serve their photos to the owner.
    const [row] = await db
      .select({ placeId: placePhotos.placeId, fileKey: placePhotos.fileKey })
      .from(placePhotos)
      .innerJoin(places, eq(places.id, placePhotos.placeId))
      .where(and(eq(placePhotos.id, photoId), eq(places.userId, userId)))
      .orderBy(asc(placePhotos.id));
    if (!row) throw new ApiException(404, 'not_found');
    const files = placePhotoFiles(config.uploadsDir, row.placeId, row.fileKey);
    const data = await readImage(size === 'thumb' ? files.thumb : files.full);
    if (!data) {
      logger.warn({ photoId }, 'file della foto mancante');
      throw new ApiException(404, 'not_found');
    }
    return c.body(new Uint8Array(data), 200, { ...IMAGE_HEADERS, 'Content-Length': String(data.length) });
  });

  return r;
}
