import { eq } from 'drizzle-orm';
import { PLACE_NAME_MAX } from '@shared/places';
import { normalizeForSearch } from '@shared/text';
import { toCents, toHalves, type visitInput } from '@shared/visits';
import type { z } from 'zod';
import type { Database } from '../db/client';
import { categories, placeVisits, places } from '../db/schema';
import { ApiException } from '../http/errors';
import { recomputePlace } from './visits';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export const INVALID_CATEGORY = () =>
  new ApiException(400, 'validation', { fields: { categoryId: 'places.errors.category_invalid' } });

/** NFKD can make a name longer than the column ("…" becomes "..."). */
export const normalizedName = (name: string) => [...normalizeForSearch(name)].slice(0, PLACE_NAME_MAX).join('');

/**
 * A place uses a subcategory that is common or the caller's own, and neither it nor its macro is archived.
 * Keeping the place's current category is always allowed, even if archived since.
 */
export async function assertCategory(
  db: Pick<Database, 'select'>,
  userId: string,
  categoryId: string,
  currentCategoryId?: string,
): Promise<void> {
  const [sub] = await db.select().from(categories).where(eq(categories.id, categoryId));
  if (!sub || sub.parentId === null || (sub.ownerId !== null && sub.ownerId !== userId)) throw INVALID_CATEGORY();
  if (categoryId === currentCategoryId) return;
  if (sub.archivedAt) throw INVALID_CATEGORY();
  const [parent] = await db.select().from(categories).where(eq(categories.id, sub.parentId));
  if (!parent || parent.archivedAt) throw INVALID_CATEGORY();
}

/** A new place and, when it has been visited already, its first visit. Call it in a transaction. */
export async function insertPlace(
  tx: Tx,
  values: typeof places.$inferInsert,
  firstVisit: z.output<typeof visitInput> | null,
  at: Date,
) {
  const [created] = await tx
    .insert(places)
    .values({ ...values, createdAt: at, updatedAt: at })
    .returning({ id: places.id });
  let visitId: string | null = null;
  if (firstVisit) {
    const [visit] = await tx
      .insert(placeVisits)
      .values({
        placeId: created!.id,
        visitedOn: firstVisit.visitedOn,
        rating: toHalves(firstVisit.rating),
        review: firstVisit.review,
        spentCents: firstVisit.spent === null ? null : toCents(firstVisit.spent),
        currency: firstVisit.currency,
        createdAt: at,
        updatedAt: at,
      })
      .returning({ id: placeVisits.id });
    visitId = visit!.id;
  }
  return { row: await recomputePlace(tx, created!.id, at), visitId };
}
