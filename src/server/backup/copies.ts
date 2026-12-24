import { eq } from 'drizzle-orm';
import { backupCopies } from '../db/schema';
import type { BackupContext, BackupOutcome } from './context';
import { openRemote, type DestinationRow } from './destinations';
import { withRetry, type UploadState } from './smb';
import { classifyError } from './tools';

/**
 * Copies a finished backup file to each of `destinations`, with up to 3 attempts for network errors. The outcome
 * of each copy is recorded on the run.
 */
export async function copyToDestinations(
  ctx: BackupContext,
  destinations: DestinationRow[],
  { runId, file, fileName, sha256 }: { runId: string; file: string; fileName: string; sha256: string },
): Promise<BackupOutcome['copies']> {
  const results: BackupOutcome['copies'] = [];
  for (const dest of destinations) {
    let copyId: string | null = null;
    let attempts = 0;
    try {
      // Inside the try: the destination may have been deleted in the meantime.
      const [copy] = await ctx.deps.db
        .insert(backupCopies)
        .values({ runId, destinationId: dest.id, startedAt: ctx.now() })
        .returning({ id: backupCopies.id });
      copyId = copy!.id;
      const remote = openRemote(ctx, dest);
      // One per copy, shared by its attempts.
      const state: UploadState = {};
      await withRetry(
        async () => {
          attempts++;
          await remote.upload(file, fileName, sha256, state);
        },
        { baseDelayMs: ctx.deps.retryDelayMs ?? 2000 },
      );
      await ctx.deps.db
        .update(backupCopies)
        .set({ status: 'success', verifiedAt: ctx.now(), attempts })
        .where(eq(backupCopies.id, copyId));
      results.push({ destinationId: dest.id, status: 'success', errorCode: null });
    } catch (err) {
      const e = classifyError(err);
      ctx.deps.logger.error(
        { runId, destination: dest.name, code: e.code, detail: e.detail, attempts },
        'copia remota non riuscita',
      );
      if (copyId !== null) {
        await ctx.deps.db
          .update(backupCopies)
          .set({ status: 'failed', attempts, errorCode: e.code })
          .where(eq(backupCopies.id, copyId))
          .catch((dbErr: unknown) => ctx.deps.logger.error({ err: dbErr }, 'esito della copia non registrato'));
      }
      results.push({ destinationId: dest.id, status: 'failed', errorCode: e.code });
    }
  }
  return results;
}
