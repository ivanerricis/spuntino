import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable, type Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { eq, gte, isNull, lt, or, sql } from 'drizzle-orm';
import type { BackupTrigger, RestoreStatus } from '@shared/backup';
import { audit } from '../audit/audit';
import { runMigrations } from '../db/migrate';
import {
  appSettings,
  auditLog,
  backupCopies,
  backupDestinations,
  backupRuns,
  backupSettings,
  sessions,
  updateSettings,
} from '../db/schema';
import { resetRegions } from '../overture/service';
import { ARCHIVE_FORMAT, DUMP, MANIFEST, extractArchive, sha256File, uploadsFolder, type Manifest } from './archive';
import { afterUnlock, HOUR, type BackupContext, type BackupOutcome } from './context';
import { freeLocalName } from './destinations';
import { PREVIOUS_UPLOADS, RESTORE_STAGING } from './lock';
import { compareSchemaVersions, latestSchemaVersion } from './schedule';
import { isDefaultSettings } from './settings';
import { BackupError, classifyError, pgStep, runPipeline } from './tools';

const RESTORE_STATUS_KEEP = 20;

/** Rows per INSERT when audit entries are written back: PostgreSQL allows 65534 parameters per statement. */
const AUDIT_INSERT_CHUNK = 1000;

/**
 * Links sent by email before the restore must not come back to life. Inside the restore transaction, so there is
 * no moment with the old links live; guarded because an older backup may not have the table.
 */
const REVOKE_TOKENS_SQL = `
DO $$ BEGIN
  IF to_regclass('public.email_tokens') IS NOT NULL THEN DELETE FROM public.email_tokens; END IF;
END $$;
`;

/**
 * A server with no configuration of its own takes the backup's NAS, cloud and schedule, but switched off: the old
 * server may still be running, and two writing in one folder would overwrite or delete each other's backups.
 * Inside the restore transaction, so they are never on, not even after a crash. Both tables date from 0001.
 */
const RECOVERED_OFF = 'spuntino:recovered-off';

const DESTINATIONS_OFF_SQL = `
UPDATE public.backup_destinations SET enabled = false WHERE kind <> 'local';
`;

const SCHEDULE_OFF_SQL = `
SELECT '${RECOVERED_OFF}' FROM public.backup_settings WHERE enabled;
UPDATE public.backup_settings SET enabled = false;
`;

/**
 * Drops what the dump recreates: the app's tables, sequences and enum types in `public`, and the `drizzle`
 * schema (migration history). Objects that belong to an extension (pg_trgm) stay. Runs inside the same
 * transaction as the restore script, so a failure leaves the database exactly as it was.
 */
const CLEAN_SQL = `
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e') LOOP
    EXECUTE format('DROP TABLE IF EXISTS public.%I CASCADE', r.relname);
  END LOOP;
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e') LOOP
    EXECUTE format('DROP SEQUENCE IF EXISTS public.%I CASCADE', r.relname);
  END LOOP;
  FOR r IN SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typtype = 'e'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = t.oid AND d.deptype = 'e') LOOP
    EXECUTE format('DROP TYPE IF EXISTS public.%I CASCADE', r.typname);
  END LOOP;
  DROP SCHEMA IF EXISTS drizzle CASCADE;
END $$;
`;

type RestoreSource = { runId: string } | { file: string };

/** `recoveredOff`: NAS, cloud or schedule came from the backup and are switched off (only set when true). */
export type RestoreOutcome = RestoreStatus & { recoveredOff?: true };

/** The steps of a restore that go through the service. */
export interface RestoreSteps {
  runFile(runId: string): Promise<{ file: string; fileName: string; cleanup: () => Promise<void> }>;
  insertRun(trigger: BackupTrigger, startedBy: string | null): Promise<string>;
  performBackup(
    runId: string,
    trigger: BackupTrigger,
    actorId: string | null,
    opts: { retention: boolean },
  ): Promise<BackupOutcome>;
  applyRetention(): Promise<number>;
}

// ─── Restore ───────────────────────────────────────────────────────────────
/**
 * Starts a restore (docs/analisi.md §22.12). Resolves once the lock is held; `done` settles at the end.
 * Steps: maintenance (API 503) → pre_restore backup → decrypt, check entries, manifest and checksums →
 * clean + restore in ONE transaction (a failure changes nothing) → migrations if the backup is older →
 * backup history (and, on an unconfigured server, NAS, cloud and schedule recovered switched off) and newer
 * audit entries kept → uploads folder swapped → all sessions and email links revoked → audit → maintenance off.
 */
export function startRestore(
  ctx: BackupContext,
  steps: RestoreSteps,
  source: RestoreSource,
  opts: { actorId: string | null; ipPrefix?: string | null } = { actorId: null },
): Promise<{ restoreId: string; done: Promise<RestoreOutcome> }> {
  const restoreId = randomUUID();
  return new Promise((resolve, reject) => {
    let started = false;
    const done = ctx.withLock(async () => {
      started = true;
      setRestoreStatus(ctx, restoreId, { status: 'running', errorCode: null, committed: false });
      const outcome = performRestore(ctx, steps, restoreId, source, opts);
      resolve({ restoreId, done: afterUnlock(outcome, done) });
      return outcome;
    });
    done.catch((err: unknown) => {
      if (!started) reject(classifyError(err));
      else ctx.deps.logger.error({ err }, 'ripristino: errore inatteso');
    });
  });
}

function setRestoreStatus(ctx: BackupContext, id: string, status: RestoreOutcome): void {
  ctx.restores.set(id, status);
  while (ctx.restores.size > RESTORE_STATUS_KEEP) ctx.restores.delete(ctx.restores.keys().next().value!);
}

async function setMaintenance(ctx: BackupContext, on: boolean): Promise<void> {
  ctx.maintenance = on ? { since: ctx.now(), reason: 'restore' } : null;
  await ctx.deps.db
    .update(appSettings)
    .set(
      on
        ? { maintenanceSince: ctx.now(), maintenanceReason: 'restore' }
        : { maintenanceSince: null, maintenanceReason: null },
    )
    .where(eq(appSettings.id, 1));
}

/** Opens an archive in `staging` and checks everything that can be checked without the database. */
export async function unpackBackup(ctx: BackupContext, file: string, staging: string) {
  const { uploadsEntry } = await extractArchive(file, ctx.keys.identity, staging);
  const manifest = JSON.parse(await readFile(path.join(staging, MANIFEST), 'utf8')) as Manifest;
  if (manifest.app !== 'spuntino' || manifest.format !== ARCHIVE_FORMAT) throw new BackupError('invalid_archive');
  const dumpFile = path.join(staging, DUMP);
  if ((await sha256File(dumpFile)) !== manifest.dumpSha256) throw new BackupError('checksum', 'dump alterato');
  const current = latestSchemaVersion(ctx.deps.migrationsDir);
  const order = compareSchemaVersions(manifest.schemaVersion, current);
  if (order > 0) throw new BackupError('schema_newer', `${manifest.schemaVersion} > ${current}`);
  return { manifest, dumpFile, order, uploadsName: uploadsFolder(manifest, uploadsEntry) };
}

/** Reads the whole dump and writes the SQL that recreates it. */
export async function dumpToSql(ctx: BackupContext, dumpFile: string, output: Writable): Promise<void> {
  await runPipeline(
    [
      {
        step: pgStep(ctx.tools, 'pg_restore', ['-f', '-', '--no-owner', '--no-privileges', '--no-comments']),
        failCode: 'database',
      },
    ],
    { input: createReadStream(dumpFile), output, timeoutMs: 2 * HOUR },
  );
}

async function performRestore(
  ctx: BackupContext,
  steps: RestoreSteps,

  restoreId: string,
  source: RestoreSource,
  opts: { actorId: string | null; ipPrefix?: string | null },
): Promise<RestoreOutcome> {
  const { db, uploadsDir, logger } = ctx.deps;
  const staging = path.join(path.dirname(uploadsDir), `${RESTORE_STAGING}${restoreId}`);
  let file: string;
  let label: string;
  let committed = false;
  let status: RestoreOutcome | undefined;
  /** A stricter retention than this server's may be in the database now. */
  let stricterRetention = false;
  let cleanupSource = async () => {};
  try {
    if ('runId' in source) {
      // Local file or, when gone, a verified copy from the NAS (fetched before anything changes).
      const run = await steps.runFile(source.runId);
      cleanupSource = run.cleanup;
      file = run.file;
      label = run.fileName;
    } else {
      file = source.file;
      label = path.basename(source.file);
      if (!existsSync(file)) throw new BackupError('not_found');
    }

    // Maintenance first: whatever is written after the safety copy would be lost.
    await setMaintenance(ctx, true);
    if (ctx.deps.maintenanceSettleMs) await sleep(ctx.deps.maintenanceSettleMs);

    // Then a safety copy of the current state: if it fails, nothing else happens.
    const preRunId = await steps.insertRun('pre_restore', opts.actorId);
    const pre = await steps.performBackup(preRunId, 'pre_restore', opts.actorId, { retention: false });
    if (pre.status !== 'success') throw new BackupError(pre.errorCode ?? 'unknown', 'backup di sicurezza non riuscito');

    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });
    const { manifest, dumpFile, order, uploadsName } = await unpackBackup(ctx, file, staging);

    // The backup history describes files on this server, not in the archive: keep it as it is now.
    const keep = {
      destinations: await db.select().from(backupDestinations),
      settings: await db.select().from(backupSettings),
      runs: await db.select().from(backupRuns),
      copies: await db.select().from(backupCopies),
    };
    // A server with no configuration of its own (a new one) takes the backup's, switched off.
    const recoverDestinations = keep.destinations.every((d) => d.kind === 'local');
    const recoverSettings = recoverDestinations && isDefaultSettings(keep.settings[0]);

    // SQL script from the dump, then BEGIN + clean + script + revoke links + COMMIT through psql.
    // If the input is cut short (crash, kill) psql never sees COMMIT and PostgreSQL rolls everything back.
    const scriptFile = path.join(staging, 'restore.sql');
    await dumpToSql(ctx, dumpFile, createWriteStream(scriptFile));
    // Read as late as possible. Entries the dump also holds are skipped when written back.
    const newerAudit = await db
      .select()
      .from(auditLog)
      .where(gte(auditLog.at, new Date(manifest.createdAt)));
    // The last update run already written to the audit log: going back would write it a second time.
    const [reported] = await db.select({ at: updateSettings.lastReportedAt }).from(updateSettings);
    const input = Readable.from(
      (async function* () {
        yield 'BEGIN;\n';
        yield CLEAN_SQL;
        for await (const chunk of createReadStream(scriptFile)) yield chunk as Buffer;
        yield REVOKE_TOKENS_SQL;
        if (recoverDestinations) yield DESTINATIONS_OFF_SQL;
        if (recoverSettings) yield SCHEDULE_OFF_SQL;
        yield '\nCOMMIT;\n';
      })(),
    );
    const printed = await runPipeline(
      [{ step: pgStep(ctx.tools, 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', '-']), failCode: 'database' }],
      { input, timeoutMs: 2 * HOUR },
    );
    committed = true;
    stricterRetention = recoverSettings;
    let recoveredOff = recoverSettings && printed.includes(RECOVERED_OFF);

    // From here on the database IS the backup: a failure is reported as such (committed: true).
    // The rest still runs before the failure is reported, so photos and history match the database.
    const migrated = order < 0;
    let failure: unknown = null;
    if (migrated) {
      try {
        await (ctx.deps.migrate ?? runMigrations)(ctx.deps.databaseUrl);
      } catch (err) {
        failure = err;
      }
    }

    // Best effort: a failure here leaves a usable app, so it is logged and the restore goes on.
    const bestEffort = async (what: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (err) {
        logger.error({ restoreId, err }, `ripristino: ${what} non riuscito`);
      }
    };
    await bestEffort('ripristino della cronologia dei backup', async () => {
      let recoveredKeep: number | undefined;
      await db.transaction(async (tx) => {
        // Children first, parents back first (foreign keys): copies → runs → destinations.
        await tx.delete(backupCopies);
        await tx.delete(backupRuns);
        // The rows just restored stay only where this server has nothing of its own. Runs and copies never
        // come back: retention would delete the old server's files.
        if (recoverDestinations) {
          // Only the local rows go (`keep.destinations` holds nothing else here). A recovered NAS or cloud
          // may have the same name: this server's row is the one renamed.
          await tx.delete(backupDestinations).where(eq(backupDestinations.kind, 'local'));
          const rows = await tx.select({ name: backupDestinations.name }).from(backupDestinations);
          const taken = rows.map((d) => d.name);
          for (const own of keep.destinations) {
            if (taken.includes(own.name)) own.name = freeLocalName(taken);
            taken.push(own.name);
          }
          // The test results were the old server's.
          const remotes = await tx
            .update(backupDestinations)
            .set({ lastTestAt: null, lastTestOk: null, lastTestError: null })
            .returning({ id: backupDestinations.id });
          if (remotes.length > 0) recoveredOff = true;
        } else await tx.delete(backupDestinations);
        if (keep.destinations.length) await tx.insert(backupDestinations).values(keep.destinations);
        if (recoverSettings) {
          const [restored] = await tx.update(backupSettings).set({ updatedAt: ctx.now() }).returning();
          if (restored && !isDefaultSettings(restored)) recoveredOff = true;
          recoveredKeep = restored?.keepLast;
        } else {
          await tx.delete(backupSettings);
          if (keep.settings.length) await tx.insert(backupSettings).values(keep.settings);
        }
        if (keep.runs.length) await tx.insert(backupRuns).values(keep.runs);
        if (keep.copies.length) await tx.insert(backupCopies).values(keep.copies);
      });
      // Only once committed. This server's retention here is the default one (recoverSettings).
      if (recoveredKeep !== undefined && recoveredKeep >= (keep.settings[0]?.keepLast ?? 7)) stricterRetention = false;
    });

    // The audit log never goes back in time. Its own step: a failure here must not undo the history above.
    await bestEffort('conservazione del registro attività', () =>
      db.transaction(async (tx) => {
        for (let i = 0; i < newerAudit.length; i += AUDIT_INSERT_CHUNK) {
          await tx
            .insert(auditLog)
            .values(newerAudit.slice(i, i + AUDIT_INSERT_CHUNK))
            .onConflictDoNothing();
        }
      }),
    );
    // Its own step too: an old backup may not have the table when its migration failed.
    await bestEffort('esito dell’ultimo aggiornamento', async () => {
      const at = reported?.at;
      if (!at) return;
      // The backup may be older than the row itself.
      await db.insert(updateSettings).values({ id: 1 }).onConflictDoNothing();
      await db
        .update(updateSettings)
        .set({ lastReportedAt: at, updatedAt: sql`${updateSettings.updatedAt}` })
        .where(or(isNull(updateSettings.lastReportedAt), lt(updateSettings.lastReportedAt, at)));
    });

    // Photos: swap folders (same file system, so rename is atomic per folder).
    const restoredUploads = path.join(staging, uploadsName);
    if (!existsSync(restoredUploads)) await mkdir(restoredUploads, { recursive: true });
    const previous = `${uploadsDir}${PREVIOUS_UPLOADS}${restoreId}`;
    if (existsSync(uploadsDir)) await rename(uploadsDir, previous);
    try {
      await rename(restoredUploads, uploadsDir);
    } catch (err) {
      // Never without a photo folder.
      if (existsSync(previous)) await rename(previous, uploadsDir);
      throw err;
    }
    await bestEffort('pulizia delle foto di prima', () => rm(previous, { recursive: true, force: true }));

    // The venues are not in the backup: every picked region is imported again.
    // From the CLI there is no service to import them now: the server does at its next check.
    await bestEffort('dati Overture', () => ctx.deps.overture?.resetAfterRestore() ?? resetRegions(db));

    // Everyone signs in again (the restored sessions table is empty anyway).
    await bestEffort('chiusura delle sessioni', () => db.delete(sessions));
    if (failure !== null) throw failure;
    await bestEffort('registro', () =>
      audit(db, {
        actorId: opts.actorId,
        action: 'backup.restored',
        targetType: 'backup',
        targetId: null,
        ipPrefix: opts.ipPrefix ?? null,
        metadata: { fileName: label, schemaVersion: manifest.schemaVersion, migrated },
        at: ctx.now(),
      }),
    );
    logger.info({ restoreId, fileName: label, migrated }, 'ripristino completato');
    status = {
      status: 'success',
      errorCode: null,
      committed: true,
      ...(recoveredOff && { recoveredOff }),
    };
    return status;
  } catch (err) {
    const e = classifyError(err);
    logger.error({ restoreId, code: e.code, detail: e.detail, committed }, 'ripristino non riuscito');
    await audit(db, {
      actorId: opts.actorId,
      action: 'backup.restore_failed',
      targetType: 'backup',
      targetId: null,
      ipPrefix: opts.ipPrefix ?? null,
      result: 'error',
      metadata: { error: e.code, committed },
      at: ctx.now(),
    }).catch(() => {});
    status = { status: 'failed', errorCode: e.code, committed };
    return status;
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    await cleanupSource().catch(() => {});
    await setMaintenance(ctx, false).catch((err: unknown) => logger.error({ err }, 'manutenzione non disattivata'));
    // Only now: whoever reads that it is over goes straight back to the app, which must answer.
    if (status) setRestoreStatus(ctx, restoreId, status);
    // Pruning skipped for the safety copy happens now, when the archive is no longer needed. Not right after
    // taking another server's stricter retention: it would delete local backups this server was keeping.
    if (!stricterRetention)
      await steps.applyRetention().catch((err: unknown) => logger.error({ err }, 'pulizia dei backup non riuscita'));
  }
}
