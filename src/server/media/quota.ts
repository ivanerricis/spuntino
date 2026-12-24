import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { placePhotos, places, placeVisits, users } from '../db/schema';
import { ApiException } from '../http/errors';

type Reader = Pick<Database, 'select'>;
export const MB = 1_000_000;

/** Bytes of a user's photos and receipts, the trash included (thumbnails and profile images are not counted). */
export async function storageUsed(db: Reader, userId: string): Promise<number> {
  const [photos] = await db
    .select({ bytes: sql<string>`coalesce(sum(${placePhotos.sizeBytes}), 0)` })
    .from(placePhotos)
    .innerJoin(places, eq(places.id, placePhotos.placeId))
    .where(eq(places.userId, userId));
  const [receipts] = await db
    .select({ bytes: sql<string>`coalesce(sum(${placeVisits.receiptSize}), 0)` })
    .from(placeVisits)
    .innerJoin(places, eq(places.id, placeVisits.placeId))
    .where(and(eq(places.userId, userId), isNotNull(placeVisits.receiptKey)));
  return Number(photos?.bytes ?? 0) + Number(receipts?.bytes ?? 0);
}

/** The user's limit in bytes, or null for none. */
export async function storageLimit(db: Reader, userId: string): Promise<number | null> {
  const [user] = await db.select({ mb: users.storageLimitMb }).from(users).where(eq(users.id, userId));
  return user?.mb == null ? null : user.mb * MB;
}

/**
 * The same, holding the user's row until the transaction ends: two uploads to different places wait for each other
 * instead of both fitting. Call it before locking any place. Without a limit nothing is held.
 */
export async function lockStorageLimit(tx: Reader, userId: string): Promise<number | null> {
  if ((await storageLimit(tx, userId)) === null) return null;
  const [user] = await tx
    .select({ mb: users.storageLimitMb })
    .from(users)
    .where(eq(users.id, userId))
    .for('no key update');
  return user?.mb == null ? null : user.mb * MB;
}

/** Refuses `added` more bytes when they would go past the limit. Taking less space than before is always fine. */
export async function assertSpace(db: Reader, userId: string, limit: number | null, added: number): Promise<void> {
  if (limit === null || added <= 0) return;
  if ((await storageUsed(db, userId)) + added > limit) throw new ApiException(409, 'storage_limit');
}
