import { and, eq, ne, sql } from 'drizzle-orm';
import { ACCOUNT_DELETION_DAYS } from '@shared/admin';
import { deleteAllSessions } from '../auth/sessions';
import type { Database } from '../db/client';
import { users } from '../db/schema';
import { ApiException } from '../http/errors';
import { handOverOwnedLists } from '../lists/handover';

const DAY_MS = 86_400_000;

export const purgeDate = (t: Date) => new Date(t.getTime() + ACCOUNT_DELETION_DAYS * DAY_MS);

/**
 * The last active admin can never be demoted, disabled or deleted. Locks the active admins, always in the same order,
 * so two requests at the same moment cannot both count the other one. Call it in the transaction that makes the change.
 */
export async function assertNotLastAdmin(tx: Pick<Database, 'select'>, id: string): Promise<void> {
  const admins = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.status, 'active')))
    .orderBy(users.id)
    .for('update');
  if (admins.length === 1 && admins[0]!.id === id) throw new ApiException(409, 'last_admin');
}

/** Disables the account now (sessions revoked) and schedules its purge; used by admins and by the user. */
export async function scheduleAccountDeletion(db: Database, id: string, t: Date): Promise<Date> {
  const after = purgeDate(t);
  await db.transaction(async (tx) => {
    await assertNotLastAdmin(tx, id);
    await tx
      .update(users)
      .set({
        status: 'pending_deletion',
        statusBeforeDeletion: sql`${users.status}`,
        deletionRequestedAt: t,
        purgeAfter: after,
      })
      .where(and(eq(users.id, id), ne(users.status, 'pending_deletion')));
    // The lists pass on at once; cancelling the deletion does not give them back.
    await handOverOwnedLists(tx, id, { deleteWhenAlone: false });
    await deleteAllSessions(tx, id);
  });
  return after;
}
