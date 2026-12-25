import { and, desc, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import { audit } from '../audit/audit';
import { backupCopies, backupDestinations, backupRuns } from '../db/schema';
import { sha256File } from './archive';
import { startLocked, type BackupContext, type BackupOutcome } from './context';
import { openRemote, REMOTE_KINDS, type DestinationRow } from './destinations';
import { withRetry, type UploadState } from './smb';
import { BackupError, classifyError } from './tools';

type CopyResults = BackupOutcome['copies'];

/**
 * Error code of a copy that is not a failure: the backup made before an update leaves its copies to the server that
 * starts afterwards, so a slow NAS does not keep the app off.
 */
const POSTPONED = 'postponed';
/** Postponed and interrupted copies are taken up again by themselves only for this long, and this many times. */
const RESUME_WINDOW_MS = 24 * 60 * 60 * 1000;
const RESUME_MAX_ATTEMPTS = 3;

/** Whether a copy is still going to be made without anybody asking. */
export function isWaiting(
  ctx: BackupContext,
  copy: { errorCode: string | null },
  run: { startedAt: Date },
  destination: { enabled: boolean },
): boolean {
  return (
    copy.errorCode === POSTPONED &&
    destination.enabled &&
    ctx.now().getTime() - run.startedAt.getTime() < RESUME_WINDOW_MS
  );
}

/** What the admin reads for a postponed copy nobody made in time. */
export const shownErrorCode = (code: string | null) => (code === POSTPONED ? 'interrupted' : code);

/**
 * Copies a finished backup file to each of `destinations`, with up to 3 attempts for network errors. The outcome
 * of each copy is recorded on the run. `resumed`: destinations where an earlier copy may have left something.
 */
export async function copyToDestinations(
  ctx: BackupContext,
  destinations: DestinationRow[],
  { runId, file, fileName, sha256 }: { runId: string; file: string; fileName: string; sha256: string },
  resumed: ReadonlySet<string> = new Set(),
): Promise<CopyResults> {
  const results: CopyResults = [];
  for (const dest of destinations) {
    let copyId: string | null = null;
    let earlier = 0;
    let attempts = 0;
    try {
      // Inside the try: the destination may have been deleted in the meantime. Counted at the start, so a copy
      // that never gets to its end is not taken up for ever.
      const start = { status: 'running', startedAt: ctx.now() } as const;
      const [copy] = await ctx.deps.db
        .insert(backupCopies)
        .values({ runId, destinationId: dest.id, ...start, attempts: 1 })
        .onConflictDoUpdate({
          target: [backupCopies.runId, backupCopies.destinationId],
          set: { ...start, verifiedAt: null, errorCode: null, attempts: sql`${backupCopies.attempts} + 1` },
        })
        .returning({ id: backupCopies.id, attempts: backupCopies.attempts });
      copyId = copy!.id;
      earlier = copy!.attempts - 1;
      const remote = openRemote(ctx, dest);
      // One per copy, shared by its attempts. After an interruption the file may be there already, complete.
      const state: UploadState = resumed.has(dest.id) ? { started: true, renaming: true } : {};
      await withRetry(
        async () => {
          attempts++;
          await remote.upload(file, fileName, sha256, state);
        },
        { baseDelayMs: ctx.deps.retryDelayMs ?? 2000 },
      );
      await ctx.deps.db
        .update(backupCopies)
        .set({ status: 'success', verifiedAt: ctx.now(), attempts: earlier + attempts })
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
          .set({ status: 'failed', attempts: earlier + attempts, errorCode: e.code })
          .where(eq(backupCopies.id, copyId))
          .catch((dbErr: unknown) => ctx.deps.logger.error({ err: dbErr }, 'esito della copia non registrato'));
      }
      results.push({ destinationId: dest.id, status: 'failed', errorCode: e.code });
    }
  }
  return results;
}

/** Leaves the copies of a backup to `resumeCopies`. */
export async function postponeCopies(ctx: BackupContext, destinations: DestinationRow[], runId: string) {
  if (destinations.length === 0) return;
  await ctx.deps.db.insert(backupCopies).values(
    destinations.map((d) => ({
      runId,
      destinationId: d.id,
      status: 'failed' as const,
      startedAt: ctx.now(),
      errorCode: POSTPONED,
    })),
  );
}

/** The steps of a later copy that go through the service. */
export interface LaterCopySteps {
  runFile(runId: string): Promise<{ file: string; fileName: string; cleanup: () => Promise<void> }>;
  applyRetention(): Promise<number>;
}

const unfinished = (ctx: BackupContext) =>
  ctx.deps.db
    .select({ run: backupRuns, destination: backupDestinations, errorCode: backupCopies.errorCode })
    .from(backupCopies)
    .innerJoin(backupRuns, eq(backupCopies.runId, backupRuns.id))
    .innerJoin(backupDestinations, eq(backupCopies.destinationId, backupDestinations.id))
    .$dynamic();

const failedCopy = () =>
  and(
    eq(backupCopies.status, 'failed'),
    eq(backupRuns.status, 'success'),
    eq(backupDestinations.enabled, true),
    inArray(backupDestinations.kind, REMOTE_KINDS),
  );

type Unfinished = Awaited<ReturnType<typeof unfinished>>;

/** Under the lock. `rows` are all of one run. Never throws. */
async function copyLater(
  ctx: BackupContext,
  steps: LaterCopySteps,
  rows: Unfinished,
  actorId: string | null,
): Promise<CopyResults> {
  const { db, logger } = ctx.deps;
  const { run } = rows[0]!;
  const destinations = rows.map((r) => r.destination);
  let results: CopyResults;
  try {
    // Checked against the run's SHA-256: a damaged file must not become the copy.
    const source = await steps.runFile(run.id);
    try {
      results = await copyToDestinations(
        ctx,
        destinations,
        {
          runId: run.id,
          file: source.file,
          fileName: source.fileName,
          sha256: run.sha256 ?? (await sha256File(source.file)),
        },
        new Set(rows.filter((r) => r.errorCode !== POSTPONED).map((r) => r.destination.id)),
      );
    } finally {
      await source.cleanup().catch(() => {});
    }
  } catch (err) {
    const { code, detail } = classifyError(err);
    logger.error({ runId: run.id, code, detail }, 'backup da copiare non leggibile');
    await db
      .update(backupCopies)
      .set({ status: 'failed', errorCode: code })
      .where(
        and(
          eq(backupCopies.runId, run.id),
          inArray(
            backupCopies.destinationId,
            destinations.map((d) => d.id),
          ),
        ),
      )
      .catch((dbErr: unknown) => logger.error({ err: dbErr }, 'esito della copia non registrato'));
    results = destinations.map((d) => ({ destinationId: d.id, status: 'failed', errorCode: code }));
  }
  await steps
    .applyRetention()
    .catch((err: unknown) => logger.error({ runId: run.id, err }, 'pulizia dei backup non riuscita'));
  const failedCopies = results.filter((r) => r.status === 'failed').length;
  await audit(db, {
    actorId,
    action: 'backup.copied',
    targetType: 'backup',
    targetId: run.id,
    result: failedCopies > 0 ? 'error' : 'ok',
    metadata: { trigger: run.trigger, fileName: run.fileName, copies: results.length, failedCopies },
    at: ctx.now(),
  }).catch((err: unknown) => logger.error({ runId: run.id, err }, 'copia non annotata nel registro'));
  return results;
}

/**
 * Makes the copies left behind by an update or by a restart, one backup at a time (the newest first). A copy that
 * failed for another reason waits for an admin. Returns how many were made and how many were not.
 */
export async function resumeCopies(
  ctx: BackupContext,
  steps: LaterCopySteps,
): Promise<{ copied: number; failed: number }> {
  const find = async () => {
    const rows = await unfinished(ctx)
      .where(
        and(
          failedCopy(),
          inArray(backupCopies.errorCode, [POSTPONED, 'interrupted']),
          lt(backupCopies.attempts, RESUME_MAX_ATTEMPTS),
          gt(backupRuns.startedAt, new Date(ctx.now().getTime() - RESUME_WINDOW_MS)),
        ),
      )
      .orderBy(desc(backupRuns.startedAt));
    return rows.filter((r) => r.run.id === rows[0]!.run.id);
  };
  const none = { copied: 0, failed: 0 };
  if ((await find()).length === 0) return none;
  try {
    const { trigger, results } = await ctx.withLock(async () => {
      const rows = await find();
      return {
        trigger: rows[0]?.run.trigger,
        results: rows.length > 0 ? await copyLater(ctx, steps, rows, null) : [],
      };
    });
    const failed = results.filter((r) => r.status === 'failed').length;
    // Whoever starts a backup by hand sees how it went.
    if (failed > 0 && trigger !== 'manual') await ctx.notify('backup_copy_failed');
    return { copied: results.length - failed, failed };
  } catch (err) {
    if (err instanceof BackupError && err.code === 'busy') return none;
    throw err;
  }
}

/** "Riprova copia": the copies of this run that failed, on the destinations still active. Resolves once it starts. */
export function retryCopies(
  ctx: BackupContext,
  steps: LaterCopySteps,
  runId: string,
  actorId: string | null,
): Promise<{ done: Promise<CopyResults> }> {
  return startLocked(ctx, 'copia di un backup: errore inatteso', async () => {
    const rows = await unfinished(ctx).where(and(failedCopy(), eq(backupRuns.id, runId)));
    if (rows.length === 0) throw new BackupError('not_found');
    return () => copyLater(ctx, steps, rows, actorId);
  });
}
