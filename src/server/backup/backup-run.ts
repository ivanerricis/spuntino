import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import type { BackupTrigger } from '@shared/backup';
import { audit } from '../audit/audit';
import { backupRuns } from '../db/schema';
import { APP_VERSION } from '../version';
import {
  ARCHIVE_FORMAT,
  DUMP,
  FilesChangedError,
  MANIFEST,
  createArchive,
  sha256File,
  verifyArchive,
  type Manifest,
} from './archive';
import { afterUnlock, HOUR, type BackupContext, type BackupOutcome } from './context';
import { backupFileName, filePath } from './files';
import { latestSchemaVersion } from './schedule';
import { assertBackupSpace } from './space';
import { BackupError, classifyError, pgStep, runPipeline } from './tools';

/** The steps of a backup that go through the service. */
export interface BackupRunSteps {
  insertRun(trigger: BackupTrigger, startedBy: string | null): Promise<string>;
  performBackup(runId: string, trigger: BackupTrigger, actorId: string | null): Promise<BackupOutcome>;
}

export interface PerformBackupSteps {
  freeFileName(at: Date, trigger: BackupTrigger): Promise<string>;
  copyToDestinations(runId: string, file: string, fileName: string, sha256: string): Promise<BackupOutcome['copies']>;
  /** Leaves the copies to the server that starts after the update. */
  postponeCopies(runId: string): Promise<void>;
  applyRetention(): Promise<number>;
}

// ─── Backup ────────────────────────────────────────────────────────────────
/**
 * Starts a backup. Resolves as soon as the lock is held and the run row exists (so the API can answer 202);
 * `done` settles when it is finished. Rejects with BackupError('busy') when another backup or restore runs.
 */
export function startBackup(
  ctx: BackupContext,
  steps: BackupRunSteps,
  opts: { trigger: BackupTrigger; startedBy?: string | null },
): Promise<{
  runId: string;
  done: Promise<BackupOutcome>;
}> {
  return new Promise((resolve, reject) => {
    let started = false;
    const done = ctx.withLock(async () => {
      const runId = await steps.insertRun(opts.trigger, opts.startedBy ?? null);
      started = true;
      const outcome = steps.performBackup(runId, opts.trigger, opts.startedBy ?? null);
      resolve({ runId, done: afterUnlock(outcome, done) });
      return outcome;
    });
    done.catch((err: unknown) => {
      if (!started) reject(classifyError(err));
      else ctx.deps.logger.error({ err }, 'backup: errore inatteso');
    });
  });
}

export async function insertRun(
  ctx: BackupContext,
  localDestinationId: () => Promise<string>,
  trigger: BackupTrigger,
  startedBy: string | null,
): Promise<string> {
  const destinationId = await localDestinationId();
  const [row] = await ctx.deps.db
    .insert(backupRuns)
    .values({
      trigger,
      startedBy,
      destinationId,
      startedAt: ctx.now(),
      appVersion: APP_VERSION,
      schemaVersion: latestSchemaVersion(ctx.deps.migrationsDir),
    })
    .returning({ id: backupRuns.id });
  return row!.id;
}

/**
 * Names have one-second resolution: two backups in the same second (a manual one right after another, the
 * safety copy of a restore) would share a file, and retention or the NAS would then lose both. Moves on by a
 * second until the name is free, here and among the runs (whose file may now be only on a NAS).
 */
export async function freeFileName(ctx: BackupContext, at: Date, trigger: BackupTrigger): Promise<string> {
  for (let i = 0; ; i++) {
    const name = backupFileName(new Date(at.getTime() + i * 1000), trigger);
    if (existsSync(filePath(ctx, name))) continue;
    const [taken] = await ctx.deps.db
      .select({ id: backupRuns.id })
      .from(backupRuns)
      .where(eq(backupRuns.fileName, name))
      .limit(1);
    if (!taken) return name;
  }
}

/** Steps 1-3 of a backup: database dump, manifest, encrypted archive in `partFile`. */
async function writeArchive(
  ctx: BackupContext,
  staging: string,
  partFile: string,
  trigger: BackupTrigger,
  startedAt: Date,
) {
  const { uploadsDir } = ctx.deps;
  const dumpFile = path.join(staging, DUMP);

  // 1. Consistent snapshot of the database (sessions and login throttling are not worth restoring).
  await runPipeline(
    [
      {
        step: pgStep(ctx.tools, 'pg_dump', [
          '-Fc',
          '--no-owner',
          '--no-privileges',
          '--exclude-table-data=sessions',
          '--exclude-table-data=auth_throttle',
          // Downloaded again from GitHub after a restore: not worth the size.
          '--exclude-table-data=overture_places',
        ]),
        failCode: 'database',
      },
    ],
    { output: createWriteStream(dumpFile), timeoutMs: 2 * HOUR },
  );

  // 2. The dump must be readable by pg_restore and contain the users table.
  const list = await runPipeline([{ step: pgStep(ctx.tools, 'pg_restore', ['--list']), failCode: 'verify_failed' }], {
    input: createReadStream(dumpFile),
    timeoutMs: HOUR,
  });
  if (!/TABLE DATA public users /.test(list)) throw new BackupError('verify_failed', 'tabella users assente');

  const manifest: Manifest = {
    format: ARCHIVE_FORMAT,
    app: 'spuntino',
    appVersion: APP_VERSION,
    schemaVersion: latestSchemaVersion(ctx.deps.migrationsDir),
    createdAt: startedAt.toISOString(),
    trigger,
    dumpSha256: await sha256File(dumpFile),
    dumpBytes: (await stat(dumpFile)).size,
    uploadsEntry: path.basename(uploadsDir),
  };
  await writeFile(path.join(staging, MANIFEST), JSON.stringify(manifest, null, 2));

  // 3. tar + age, written under a temporary name and renamed only when complete.
  await createArchive({ stagingDir: staging, uploadsDir, recipient: ctx.keys.recipient, outFile: partFile });
}

/**
 * Runs inside the lock. Never throws: the outcome is written to backup_runs and the audit log.
 * `retention: false` for the safety copy of a restore: pruning then could delete the backup being restored.
 */
export async function performBackup(
  ctx: BackupContext,
  steps: PerformBackupSteps,

  runId: string,
  trigger: BackupTrigger,
  actorId: string | null,
  { retention = true }: { retention?: boolean } = {},
): Promise<BackupOutcome> {
  const { backupDir, uploadsDir } = ctx.deps;
  const startedAt = ctx.now();
  const staging = path.join(backupDir, `.staging-${runId}`);
  let fileName: string;
  let finalFile: string | undefined;
  let partFile: string | undefined;
  let sizeBytes: number;
  let sha256: string;
  try {
    // Inside the try: a failure here must end the run too, not leave it "running".
    fileName = await steps.freeFileName(startedAt, trigger);
    finalFile = path.join(backupDir, fileName);
    partFile = `${finalFile}.part`;
    await mkdir(staging, { recursive: true });
    await mkdir(uploadsDir, { recursive: true });
    await assertBackupSpace(ctx);
    try {
      await writeArchive(ctx, staging, partFile, trigger, startedAt);
    } catch (err) {
      if (!(err instanceof FilesChangedError)) throw err;
      // A photo added or removed meanwhile. The dump is redone too: a photo removed after it would be
      // referenced by the database and missing from the archive.
      ctx.deps.logger.warn({ runId, detail: err.detail }, 'foto cambiate durante il backup: si riprova');
      await rm(partFile, { force: true });
      await writeArchive(ctx, staging, partFile, trigger, startedAt);
    }
    await rename(partFile, finalFile);

    // 4. Read it back: decrypt with our key and list the contents.
    await verifyArchive(finalFile, ctx.keys.identity);

    sizeBytes = (await stat(finalFile)).size;
    sha256 = await sha256File(finalFile);
    await ctx.deps.db
      .update(backupRuns)
      .set({ status: 'success', finishedAt: ctx.now(), fileName, sizeBytes, sha256 })
      .where(eq(backupRuns.id, runId));
  } catch (err) {
    const e = classifyError(err);
    ctx.deps.logger.error({ runId, trigger, code: e.code, detail: e.detail }, 'backup non riuscito');
    if (partFile) await rm(partFile, { force: true }).catch(() => {});
    if (finalFile) await rm(finalFile, { force: true }).catch(() => {});
    await ctx.deps.db
      .update(backupRuns)
      .set({ status: 'failed', finishedAt: ctx.now(), errorCode: e.code, errorMessage: null })
      .where(eq(backupRuns.id, runId))
      .catch(() => {});
    await audit(ctx.deps.db, {
      actorId,
      action: 'backup.failed',
      targetType: 'backup',
      targetId: runId,
      result: 'error',
      metadata: { trigger, error: e.code },
      at: ctx.now(),
    }).catch(() => {});
    return { runId, status: 'failed', errorCode: e.code, fileName: null, copies: [] };
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }

  // The backup is good from here on: nothing below may delete it or report it as failed.
  const { logger } = ctx.deps;
  // 5. Copies on the NAS (3-2-1). The safety copy of a restore stays local: a NAS that is down must
  //    not block or slow down a restore. A failed copy does not fail the backup: it is reported apart.
  let copies: BackupOutcome['copies'] = [];
  let copiesError = false;
  if (trigger !== 'pre_restore') {
    try {
      // Before an update the app is off: the copies wait for it to be back.
      if (trigger === 'pre_update') await steps.postponeCopies(runId);
      else copies = await steps.copyToDestinations(runId, finalFile, fileName, sha256);
    } catch (err) {
      copiesError = true;
      logger.error({ runId, err }, 'copie remote non riuscite');
    }
  }
  if (retention) {
    await steps
      .applyRetention()
      .catch((err: unknown) => logger.error({ runId, err }, 'pulizia dei backup non riuscita'));
  }
  const failedCopies = copies.filter((c) => c.status === 'failed').length;
  await audit(ctx.deps.db, {
    actorId,
    action: 'backup.created',
    targetType: 'backup',
    targetId: runId,
    result: failedCopies > 0 || copiesError ? 'error' : 'ok',
    metadata: { trigger, fileName, sizeBytes, copies: copies.length, failedCopies },
    at: ctx.now(),
  }).catch((err: unknown) => logger.error({ runId, err }, 'backup non annotato nel registro'));
  logger.info({ runId, trigger, fileName, sizeBytes, copies: copies.length, failedCopies }, 'backup completato');
  return { runId, status: 'success', errorCode: null, fileName, copies };
}
