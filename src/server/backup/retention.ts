import { readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { and, desc, eq, inArray, isNotNull, lt, ne, type SQL } from 'drizzle-orm';
import type { BackupSettingsDto, BackupTrigger } from '@shared/backup';
import { appSettings, backupCopies, backupRuns } from '../db/schema';
import { ARCHIVE_EXT, DUMP } from './archive';
import type { BackupContext } from './context';
import { openRemote, type DestinationRow } from './destinations';
import { filePath } from './files';
import { PREVIOUS_UPLOADS, RESTORE_STAGING } from './lock';
import { BackupError, classifyError } from './tools';

const FAILED_RUNS_KEEP_DAYS = 90;

/** Safety copies made before a restore, kept on top of `keepLast`: failed restores must not push out real backups. */
const SAFETY_COPIES_KEEP = 3;

/** Remote copies being downloaded do not hold the lock: only a file this old is certainly abandoned. */
const FETCHED_FILE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** What retention reads through the service. */
interface RetentionSteps {
  loadSettings(): Promise<BackupSettingsDto>;
  localDestinationId(): Promise<string>;
  remoteDestinations(): Promise<DestinationRow[]>;
}

/**
 * Keeps the newest `keepLast` successful backups on each destination: locally, and on every active NAS or cloud
 * among its verified copies. Safety copies of a restore (local only) have a limit of their own. A run leaves the history once no copy of it is left anywhere. Failed runs
 * leave the history after 90 days. A destination that cannot be reached keeps its old copies until the next time.
 */
export async function applyRetention(ctx: BackupContext, steps: RetentionSteps): Promise<number> {
  const { keepLast } = await steps.loadSettings();
  const destinationId = await steps.localDestinationId();
  const beyond = (kind: SQL, keep: number) =>
    ctx.deps.db
      .select({ id: backupRuns.id, fileName: backupRuns.fileName })
      .from(backupRuns)
      .where(and(eq(backupRuns.status, 'success'), eq(backupRuns.destinationId, destinationId), kind))
      .orderBy(desc(backupRuns.startedAt))
      .offset(keep);
  const old = [
    ...(await beyond(ne(backupRuns.trigger, 'pre_restore'), keepLast)),
    ...(await beyond(eq(backupRuns.trigger, 'pre_restore'), SAFETY_COPIES_KEEP)),
  ];
  for (const run of old) {
    if (run.fileName) await rm(filePath(ctx, run.fileName), { force: true });
  }

  for (const dest of (await steps.remoteDestinations()).filter((d) => d.enabled)) {
    const extra = await ctx.deps.db
      .select({ copyId: backupCopies.id, fileName: backupRuns.fileName })
      .from(backupCopies)
      .innerJoin(backupRuns, eq(backupCopies.runId, backupRuns.id))
      .where(and(eq(backupCopies.destinationId, dest.id), eq(backupCopies.status, 'success')))
      .orderBy(desc(backupRuns.startedAt))
      .offset(keepLast);
    for (const copy of extra) {
      try {
        if (copy.fileName) await openRemote(ctx, dest).remove(copy.fileName);
        await ctx.deps.db.delete(backupCopies).where(eq(backupCopies.id, copy.copyId));
      } catch (err) {
        ctx.deps.logger.warn(
          { destination: dest.name, code: classifyError(err).code },
          'copia remota vecchia non rimossa',
        );
        break; // unreachable now: try again after the next backup
      }
    }
  }

  // Runs with no file left: not here (beyond the limit) and no verified copy on any NAS.
  if (old.length > 0) {
    const withCopies = await ctx.deps.db
      .selectDistinct({ runId: backupCopies.runId })
      .from(backupCopies)
      .where(
        and(
          eq(backupCopies.status, 'success'),
          inArray(
            backupCopies.runId,
            old.map((r) => r.id),
          ),
        ),
      );
    const kept = new Set(withCopies.map((c) => c.runId));
    const gone = old.filter((r) => !kept.has(r.id)).map((r) => r.id);
    if (gone.length > 0) await ctx.deps.db.delete(backupRuns).where(inArray(backupRuns.id, gone));
  }
  await ctx.deps.db
    .delete(backupRuns)
    .where(
      and(
        eq(backupRuns.status, 'failed'),
        lt(backupRuns.startedAt, new Date(ctx.now().getTime() - FAILED_RUNS_KEEP_DAYS * 86_400_000)),
      ),
    );
  return old.length;
}

/**
 * Cleans up after a crash, when nobody holds the lock (no backup or restore can be running anywhere):
 * runs left "running" become "interrupted", and a maintenance flag left by a restore is cleared, otherwise
 * the API would answer 503 forever. Temporary files (some hold the database in clear) are removed, and a photo
 * folder swap cut in half is completed. Runs at server start and at every scheduler check. Returns the runs fixed.
 */
export async function markInterrupted(ctx: BackupContext): Promise<Array<{ trigger: BackupTrigger; startedAt: Date }>> {
  try {
    return await ctx.withLock(async () => {
      const rows = await ctx.deps.db
        .update(backupRuns)
        .set({ status: 'failed', finishedAt: ctx.now(), errorCode: 'interrupted' })
        .where(eq(backupRuns.status, 'running'))
        .returning({ trigger: backupRuns.trigger, startedAt: backupRuns.startedAt });
      await ctx.deps.db
        .update(backupCopies)
        .set({ status: 'failed', errorCode: 'interrupted' })
        .where(eq(backupCopies.status, 'running'));
      const cleared = await ctx.deps.db
        .update(appSettings)
        .set({ maintenanceSince: null, maintenanceReason: null })
        .where(and(eq(appSettings.id, 1), isNotNull(appSettings.maintenanceSince)))
        .returning({ id: appSettings.id });
      if (cleared.length > 0)
        ctx.deps.logger.warn({}, 'manutenzione rimasta attiva dopo un ripristino interrotto: disattivata');
      await cleanLeftovers(ctx).catch((err: unknown) =>
        ctx.deps.logger.error({ err }, 'file temporanei dei backup non rimossi'),
      );
      return rows;
    });
  } catch (err) {
    if (err instanceof BackupError && err.code === 'busy') return [];
    throw err;
  }
}

/** Files of a backup or restore that crashed. Only under the lock: nobody else can be using them. */
async function cleanLeftovers(ctx: BackupContext): Promise<void> {
  const { backupDir, uploadsDir, logger } = ctx.deps;
  const drop = (target: string) => rm(target, { recursive: true, force: true });
  const list = (dir: string) => readdir(dir, { withFileTypes: true }).catch(() => []);
  let removed = 0;
  for (const { name } of await list(backupDir)) {
    const file = path.join(backupDir, name);
    let stale = name.startsWith('.staging-') || (name.startsWith('spuntino-') && name.endsWith(`${ARCHIVE_EXT}.part`));
    if (name.startsWith('.fetch-')) {
      const info = await stat(file).catch(() => null);
      stale = info !== null && ctx.now().getTime() - info.mtimeMs > FETCHED_FILE_MAX_AGE_MS;
    }
    if (!stale) continue;
    await drop(file);
    removed++;
  }

  const parent = path.dirname(uploadsDir);
  const entries = (await list(parent)).map((e) => e.name);
  const previousPrefix = `${path.basename(uploadsDir)}${PREVIOUS_UPLOADS}`;
  // A crash between the two renames: the database is already the restored one, so its photos go in place.
  for (const name of entries.filter((n) => n.startsWith(previousPrefix))) {
    const previous = path.join(parent, name);
    const staging = path.join(parent, `${RESTORE_STAGING}${name.slice(previousPrefix.length)}`);
    const restored = (await list(staging)).find((e) => e.isDirectory());
    const source = restored ? path.join(staging, restored.name) : previous;
    if (await hasNoFiles(uploadsDir)) {
      await drop(uploadsDir);
      await rename(source, uploadsDir);
      logger.warn({}, 'cartella delle foto sistemata dopo un ripristino interrotto');
    } else if (restored) {
      // New photos were saved in the meantime: a person has to look, nothing is deleted.
      logger.error({ previous, staging }, 'ripristino interrotto: cartelle delle foto da controllare a mano');
      await rm(path.join(staging, DUMP), { force: true });
      await rm(path.join(staging, 'restore.sql'), { force: true });
      entries.splice(entries.indexOf(path.basename(staging)), 1);
      continue;
    }
    await drop(previous);
    removed++;
  }
  for (const name of entries.filter((n) => n.startsWith(RESTORE_STAGING))) {
    await drop(path.join(parent, name));
    removed++;
  }
  if (removed > 0) logger.warn({ removed }, 'file temporanei di un backup o ripristino interrotto rimossi');
}

/** True for a missing folder too. Stops at the first file. */
async function hasNoFiles(dir: string): Promise<boolean> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  for (const e of entries) {
    if (!e.isDirectory() || !(await hasNoFiles(path.join(dir, e.name)))) return false;
  }
  return true;
}
