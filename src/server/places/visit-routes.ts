import { and, count, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { PhotoDto, PlaceDto } from '@shared/places';
import {
  VISIT_PHOTOS_MAX,
  toCents,
  toHalves,
  visitInput,
  visitPhotoOrderRequest,
  type ReceiptDto,
  type VisitDto,
} from '@shared/visits';
import { requireAuth } from '../authz/middleware';
import type { AuthDeps } from '../auth/context';
import type { Database } from '../db/client';
import { placePhotos, placeVisits, places } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody, parseQuery } from '../http/validate';
import { processPhoto, processReceipt } from '../media/images';
import {
  IMAGE_HEADERS,
  newFileKey,
  placePhotoFiles,
  readImage,
  receiptFiles,
  removeFiles,
  writeFileAtomic,
} from '../media/storage';
import { readUploadedFile } from '../media/upload';
import { idParam, photoDto, receiptDto, visitDtoOf, visitPhotosOf, type PhotoRow, type VisitRow } from './dto';
import { placeDetail, recomputePlace } from './visits';

/** POST /api/places/:id/visits and PUT /api/visits/:id answer with the updated place and the visit. */
export interface VisitMutationResponse {
  place: PlaceDto;
  visit: VisitDto;
}

const imageQuery = z.object({ size: z.enum(['thumb', 'full']).default('full') });

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Mounted at /api: visits of a place, their photos and receipts. */
export function createVisitRoutes({ db, config, now, logger }: AuthDeps) {
  const r = new Hono<AppEnv>();
  const me = (c: { get(k: 'auth'): AppEnv['Variables']['auth'] }) => c.get('auth')!.user.id;

  /** Visit of the caller, no lock. `scope` 'active' refuses places in the trash. */
  async function ownedVisit(userId: string, visitId: string, scope: 'active' | 'any' = 'active') {
    const conds = [eq(placeVisits.id, visitId), eq(places.userId, userId)];
    if (scope === 'active') conds.push(isNull(places.deletedAt));
    const [row] = await db
      .select({ visit: placeVisits })
      .from(placeVisits)
      .innerJoin(places, eq(places.id, placeVisits.placeId))
      .where(and(...conds));
    if (!row) throw new ApiException(404, 'not_found');
    return row.visit;
  }

  /** Inside a transaction: locks the (active, owned) place of the visit, then reads the visit fresh. */
  async function lockVisit(tx: Tx, userId: string, visitId: string): Promise<VisitRow> {
    const [v] = await tx.select({ placeId: placeVisits.placeId }).from(placeVisits).where(eq(placeVisits.id, visitId));
    if (!v) throw new ApiException(404, 'not_found');
    const [place] = await tx
      .select({ id: places.id })
      .from(places)
      .where(and(eq(places.id, v.placeId), eq(places.userId, userId), isNull(places.deletedAt)))
      .for('update');
    if (!place) throw new ApiException(404, 'not_found');
    const [visit] = await tx.select().from(placeVisits).where(eq(placeVisits.id, visitId));
    if (!visit) throw new ApiException(404, 'not_found');
    return visit;
  }

  async function activePlace(userId: string, id: string) {
    const [row] = await db
      .select({ id: places.id })
      .from(places)
      .where(and(eq(places.id, id), eq(places.userId, userId), isNull(places.deletedAt)));
    if (!row) throw new ApiException(404, 'not_found');
    return row;
  }

  const visitValues = (body: ReturnType<typeof visitInput.parse>) => ({
    visitedOn: body.visitedOn,
    rating: toHalves(body.rating),
    review: body.review,
    spentCents: body.spent === null ? null : toCents(body.spent),
    currency: body.currency,
  });

  const filesOf = (placeId: string, photos: Pick<PhotoRow, 'fileKey'>[], receiptKey: string | null) => [
    ...photos.flatMap((p) => {
      const f = placePhotoFiles(config.uploadsDir, placeId, p.fileKey);
      return [f.full, f.thumb];
    }),
    ...(receiptKey
      ? (() => {
          const f = receiptFiles(config.uploadsDir, placeId, receiptKey);
          return [f.full, f.thumb];
        })()
      : []),
  ];

  // ─── Visits ───────────────────────────────────────────────────────────────
  r.post('/places/:id/visits', requireAuth, async (c) => {
    const userId = me(c);
    const placeId = idParam(c.req.param('id'));
    await activePlace(userId, placeId);
    const body = await parseBody(c, visitInput);
    const t = now();
    const { place, visit } = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select({ id: places.id })
        .from(places)
        .where(and(eq(places.id, placeId), eq(places.userId, userId), isNull(places.deletedAt)))
        .for('update');
      if (!locked) throw new ApiException(404, 'not_found');
      const [inserted] = await tx
        .insert(placeVisits)
        .values({ ...visitValues(body), placeId, createdAt: t, updatedAt: t })
        .returning();
      return { visit: inserted!, place: await recomputePlace(tx, placeId, t) };
    });
    return c.json<VisitMutationResponse>({ place: await placeDetail(db, place), visit: visitDtoOf(visit, []) }, 201);
  });

  r.put('/visits/:id', requireAuth, async (c) => {
    const userId = me(c);
    const visitId = idParam(c.req.param('id'));
    await ownedVisit(userId, visitId);
    const body = await parseBody(c, visitInput);
    const t = now();
    const { place, visit } = await db.transaction(async (tx) => {
      const current = await lockVisit(tx, userId, visitId);
      const [updated] = await tx
        .update(placeVisits)
        .set({ ...visitValues(body), updatedAt: t })
        .where(eq(placeVisits.id, visitId))
        .returning();
      return { visit: updated!, place: await recomputePlace(tx, current.placeId, t) };
    });
    return c.json<VisitMutationResponse>({
      place: await placeDetail(db, place),
      visit: visitDtoOf(visit, await visitPhotosOf(db, visitId)),
    });
  });

  /** Removes the visit with its photos and receipt; the last one brings the place back to "to visit". */
  r.delete('/visits/:id', requireAuth, async (c) => {
    const userId = me(c);
    const visitId = idParam(c.req.param('id'));
    await ownedVisit(userId, visitId);
    const { place, files } = await db.transaction(async (tx) => {
      const current = await lockVisit(tx, userId, visitId);
      const photos = await visitPhotosOf(tx, visitId);
      await tx.delete(placeVisits).where(eq(placeVisits.id, visitId));
      return {
        place: await recomputePlace(tx, current.placeId, now()),
        files: filesOf(current.placeId, photos, current.receiptKey),
      };
    });
    // Files go only after the commit.
    await removeFiles(logger, files);
    return c.json<PlaceDto>(await placeDetail(db, place));
  });

  /** Removes every visit of the place (with photos and receipts): back to "to visit". */
  r.delete('/places/:id/visits', requireAuth, async (c) => {
    const userId = me(c);
    const placeId = idParam(c.req.param('id'));
    await activePlace(userId, placeId);
    const { place, files } = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select({ id: places.id })
        .from(places)
        .where(and(eq(places.id, placeId), eq(places.userId, userId), isNull(places.deletedAt)))
        .for('update');
      if (!locked) throw new ApiException(404, 'not_found');
      const photos = await tx
        .select()
        .from(placePhotos)
        .where(and(eq(placePhotos.placeId, placeId), isNotNull(placePhotos.visitId)));
      const receipts = await tx
        .select({ key: placeVisits.receiptKey })
        .from(placeVisits)
        .where(and(eq(placeVisits.placeId, placeId), isNotNull(placeVisits.receiptKey)));
      await tx.delete(placeVisits).where(eq(placeVisits.placeId, placeId));
      return {
        place: await recomputePlace(tx, placeId, now()),
        files: [...filesOf(placeId, photos, null), ...receipts.flatMap((x) => filesOf(placeId, [], x.key))],
      };
    });
    await removeFiles(logger, files);
    return c.json<PlaceDto>(await placeDetail(db, place));
  });

  // ─── Visit photos ─────────────────────────────────────────────────────────
  r.post('/visits/:id/photos', requireAuth, async (c) => {
    const userId = me(c);
    const visitId = idParam(c.req.param('id'));
    const visit = await ownedVisit(userId, visitId);
    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(placePhotos)
      .where(eq(placePhotos.visitId, visitId));
    if (n >= VISIT_PHOTOS_MAX) throw new ApiException(409, 'photos_limit');

    const processed = await processPhoto(await readUploadedFile(c));
    const key = newFileKey();
    const files = placePhotoFiles(config.uploadsDir, visit.placeId, key);
    await writeFileAtomic(files.full, processed.full);
    await writeFileAtomic(files.thumb, processed.thumb);
    try {
      const inserted = await db.transaction(async (tx) => {
        // The place lock serialises concurrent uploads, so the limit cannot be overshot.
        await lockVisit(tx, userId, visitId);
        const [stats] = await tx
          .select({ n: sql<number>`count(*)::int`, next: sql<number>`coalesce(max(${placePhotos.sortOrder}) + 1, 0)` })
          .from(placePhotos)
          .where(eq(placePhotos.visitId, visitId));
        if ((stats?.n ?? 0) >= VISIT_PHOTOS_MAX) throw new ApiException(409, 'photos_limit');
        const [photo] = await tx
          .insert(placePhotos)
          .values({
            placeId: visit.placeId,
            visitId,
            fileKey: key,
            width: processed.width,
            height: processed.height,
            sizeBytes: processed.full.length,
            sortOrder: stats?.next ?? 0,
          })
          .returning();
        const t = now();
        await tx.update(placeVisits).set({ updatedAt: t }).where(eq(placeVisits.id, visitId));
        await tx.update(places).set({ updatedAt: t }).where(eq(places.id, visit.placeId));
        return photo!;
      });
      return c.json<PhotoDto>(photoDto(inserted), 201);
    } catch (err) {
      await removeFiles(logger, [files.full, files.thumb]);
      throw err;
    }
  });

  r.put('/visits/:id/photos/order', requireAuth, async (c) => {
    const userId = me(c);
    const visitId = idParam(c.req.param('id'));
    await ownedVisit(userId, visitId);
    const { ids } = await parseBody(c, visitPhotoOrderRequest);
    const result = await db.transaction(async (tx) => {
      const current = await lockVisit(tx, userId, visitId);
      const photos = await visitPhotosOf(tx, visitId);
      const known = new Set(photos.map((p) => p.id));
      if (ids.length !== photos.length || new Set(ids).size !== ids.length || !ids.every((id) => known.has(id))) {
        throw new ApiException(400, 'validation', { fields: { ids: 'places.errors.photo_order_invalid' } });
      }
      for (const [i, id] of ids.entries()) {
        await tx.update(placePhotos).set({ sortOrder: i }).where(eq(placePhotos.id, id));
      }
      const t = now();
      await tx.update(placeVisits).set({ updatedAt: t }).where(eq(placeVisits.id, visitId));
      await tx.update(places).set({ updatedAt: t }).where(eq(places.id, current.placeId));
      return visitPhotosOf(tx, visitId);
    });
    return c.json<{ photos: PhotoDto[] }>({ photos: result.map(photoDto) });
  });

  // ─── Receipt ──────────────────────────────────────────────────────────────
  r.put('/visits/:id/receipt', requireAuth, async (c) => {
    const userId = me(c);
    const visitId = idParam(c.req.param('id'));
    const visit = await ownedVisit(userId, visitId);
    const processed = await processReceipt(await readUploadedFile(c));
    const key = newFileKey();
    const files = receiptFiles(config.uploadsDir, visit.placeId, key);
    await writeFileAtomic(files.full, processed.full);
    await writeFileAtomic(files.thumb, processed.thumb);
    let previousKey: string | null;
    let saved: VisitRow;
    try {
      ({ previousKey, saved } = await db.transaction(async (tx) => {
        const current = await lockVisit(tx, userId, visitId);
        const t = now();
        const [row] = await tx
          .update(placeVisits)
          .set({
            receiptKey: key,
            receiptWidth: processed.width,
            receiptHeight: processed.height,
            receiptSize: processed.full.length,
            updatedAt: t,
          })
          .where(eq(placeVisits.id, visitId))
          .returning();
        await tx.update(places).set({ updatedAt: t }).where(eq(places.id, current.placeId));
        return { previousKey: current.receiptKey, saved: row! };
      }));
    } catch (err) {
      await removeFiles(logger, [files.full, files.thumb]);
      throw err;
    }
    if (previousKey) {
      const old = receiptFiles(config.uploadsDir, visit.placeId, previousKey);
      await removeFiles(logger, [old.full, old.thumb]);
    }
    return c.json<ReceiptDto>(receiptDto(saved)!);
  });

  r.delete('/visits/:id/receipt', requireAuth, async (c) => {
    const userId = me(c);
    const visitId = idParam(c.req.param('id'));
    await ownedVisit(userId, visitId);
    const { previousKey, placeId } = await db.transaction(async (tx) => {
      const current = await lockVisit(tx, userId, visitId);
      if (!current.receiptKey) throw new ApiException(404, 'not_found');
      const t = now();
      await tx
        .update(placeVisits)
        .set({ receiptKey: null, receiptWidth: null, receiptHeight: null, receiptSize: null, updatedAt: t })
        .where(eq(placeVisits.id, visitId));
      await tx.update(places).set({ updatedAt: t }).where(eq(places.id, current.placeId));
      return { previousKey: current.receiptKey, placeId: current.placeId };
    });
    await removeFiles(logger, filesOf(placeId, [], previousKey));
    return c.body(null, 204);
  });

  r.get('/visits/:id/receipt', requireAuth, async (c) => {
    const userId = me(c);
    const visitId = idParam(c.req.param('id'));
    const { size } = parseQuery(c, imageQuery);
    // Ownership goes through the place; trashed places still serve their receipts to the owner.
    const visit = await ownedVisit(userId, visitId, 'any');
    if (!visit.receiptKey) throw new ApiException(404, 'not_found');
    // The URL stays the same when the receipt is replaced, so it is revalidated (ETag) instead of cached forever.
    const etag = `"${visit.receiptKey}${size === 'thumb' ? '-t' : ''}"`;
    const headers = { ...IMAGE_HEADERS, 'Cache-Control': 'private, no-cache', ETag: etag };
    if (c.req.header('if-none-match') === etag) return c.body(null, 304, headers);
    const files = receiptFiles(config.uploadsDir, visit.placeId, visit.receiptKey);
    const data = await readImage(size === 'thumb' ? files.thumb : files.full);
    if (!data) {
      logger.warn({ visitId }, 'file della ricevuta mancante');
      throw new ApiException(404, 'not_found');
    }
    return c.body(new Uint8Array(data), 200, { ...headers, 'Content-Length': String(data.length) });
  });

  return r;
}
