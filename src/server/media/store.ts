import type { SQL } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { PhotoDto } from '@shared/places';
import type { Database } from '../db/client';
import { placePhotos } from '../db/schema';
import { ApiException } from '../http/errors';
import { photoDto } from '../places/dto';
import { processPhoto } from './images';
import { assertSpace, lockStorageLimit, storageLimit } from './quota';
import { newFileKey, placePhotoFiles, removeFiles, writeFileAtomic, type WarnLogger } from './storage';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

interface StoreDeps {
  db: Database;
  uploadsDir: string;
  logger: WarnLogger;
}

/** Puts new files in place, then runs `save`: when that fails the files go away, so the disk never keeps orphans. */
async function withFiles<T>(logger: WarnLogger, files: [path: string, data: Buffer][], save: () => Promise<T>) {
  try {
    for (const [path, data] of files) await writeFileAtomic(path, data);
    return await save();
  } catch (err) {
    await removeFiles(
      logger,
      files.map(([path]) => path),
    );
    throw err;
  }
}

/** A photo of a place or of one of its visits: resized, written with its thumbnail and added after the others. */
export async function storePhoto(
  { db, uploadsDir, logger }: StoreDeps,
  o: {
    userId: string;
    placeId: string;
    visitId: string | null;
    /** The photos the limit counts: those of the place itself, or those of the visit. */
    siblings: SQL;
    max: number;
    read: () => Promise<Buffer>;
    /** Locks the place, so that uploads at the same moment wait for each other; throws when it is gone. */
    lock: (tx: Tx) => Promise<unknown>;
    /** Marks place and visit as changed. */
    touch: (tx: Tx) => Promise<unknown>;
  },
): Promise<PhotoDto> {
  const count = async (tx: Pick<Database, 'select'>) => {
    const [stats] = await tx
      .select({ n: sql<number>`count(*)::int`, next: sql<number>`coalesce(max(${placePhotos.sortOrder}) + 1, 0)` })
      .from(placePhotos)
      .where(o.siblings);
    if ((stats?.n ?? 0) >= o.max) throw new ApiException(409, 'photos_limit');
    return stats?.next ?? 0;
  };
  // Before the work on the image.
  await count(db);
  await assertSpace(db, o.userId, await storageLimit(db, o.userId), 1);
  const image = await processPhoto(await o.read());
  const key = newFileKey();
  const files = placePhotoFiles(uploadsDir, o.placeId, key);
  return withFiles(
    logger,
    [
      [files.full, image.full],
      [files.thumb, image.thumb],
    ],
    () =>
      db.transaction(async (tx) => {
        const limit = await lockStorageLimit(tx, o.userId);
        await o.lock(tx);
        await assertSpace(tx, o.userId, limit, image.full.length);
        // Again, now that nobody else can add one.
        const sortOrder = await count(tx);
        const [photo] = await tx
          .insert(placePhotos)
          .values({
            placeId: o.placeId,
            visitId: o.visitId,
            fileKey: key,
            width: image.width,
            height: image.height,
            sizeBytes: image.full.length,
            sortOrder,
          })
          .returning();
        await o.touch(tx);
        return photoDto(photo!);
      }),
  );
}

/** The one image a user has of a kind (avatar, rating image): the new file, the row, then the old file goes. */
export async function replaceUserImage(
  logger: WarnLogger,
  o: { file: string; image: Buffer; current: () => Promise<string | null>; save: () => Promise<unknown> },
): Promise<void> {
  const old = await withFiles(logger, [[o.file, o.image]], async () => {
    const before = await o.current();
    await o.save();
    return before;
  });
  if (old) await removeFiles(logger, [old]);
}
