import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { and, desc, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import {
  BACKUP_HISTORY_LIMIT,
  type BackupCopyDto,
  type BackupDestinationDto,
  type BackupErrorCode,
  type BackupOverview,
  type BackupRunDto,
  type BackupSettingsDto,
  type BackupTrigger,
  type RestoreStatus,
} from '@shared/backup';
import { audit } from '../audit/audit';
import type { Database } from '../db/client';
import { runMigrations } from '../db/migrate';
import { decrypt, encrypt } from '../auth/secret-box';
import { appSettings, backupCopies, backupDestinations, backupRuns, backupSettings, sessions } from '../db/schema';
import type { OvertureService } from '../overture/service';
import { APP_VERSION } from '../version';
import { deriveAgeKeyPair, type AgeKeyPair } from './age-key';
import {
  ARCHIVE_EXT,
  ARCHIVE_FORMAT,
  DUMP,
  MANIFEST,
  createArchive,
  extractArchive,
  sha256File,
  verifyArchive,
  type Manifest,
} from './archive';
import { compareSchemaVersions, isDue, latestSchemaVersion, nextSlot } from './schedule';
import { createSmbClient, withRetry, type SmbClient, type SmbTarget } from './smb';
import { BackupError, classifyError, pgStep, runPipeline, type ToolsConfig } from './tools';

const HOUR = 60 * 60 * 1000;
/** One key for every backup and restore, in every process (server and CLI). */
const LOCK_SQL = sql`select pg_try_advisory_xact_lock(hashtext('spuntino:backup')) as ok`;

/**
 * `done` settles only once the lock's transaction has committed: the outcome is known a moment earlier, and a
 * backup started right then (the next one in a script, the CLI after a restore) would otherwise find it busy.
 */
function afterUnlock<T>(outcome: Promise<T>, lock: Promise<unknown>): Promise<T> {
  return outcome.then(async (value) => {
    await lock.catch(() => undefined);
    return value;
  });
}
const LOCAL_DESTINATION = 'Locale';
const FAILED_RUNS_KEEP_DAYS = 90;
const RESTORE_STATUS_KEEP = 20;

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

export interface BackupServiceDeps {
  db: Database;
  logger: Pick<Logger, 'info' | 'warn' | 'error'>;
  databaseUrl: string;
  secretKey: Buffer;
  /** Local destination: BACKUP_DIR. */
  backupDir: string;
  uploadsDir: string;
  dockerContainer?: string | undefined;
  /** Development only: run smbclient inside this container (the dev Samba). */
  smbDockerContainer?: string | undefined;
  /** Injected in tests. */
  smb?: SmbClient;
  /** Waits between NAS retries (tests use 0). */
  retryDelayMs?: number;
  now?: () => Date;
  /** Injected in tests. */
  migrate?: (url: string) => Promise<void>;
  migrationsDir?: string;
  /** After a restore the Overture venues (left out of backups) are imported again. */
  overture?: Pick<OvertureService, 'resetAfterRestore'>;
}

export interface BackupOutcome {
  runId: string;
  status: 'success' | 'failed';
  errorCode: BackupErrorCode | null;
  fileName: string | null;
  /** Copies on the NAS destinations (empty when none is configured). */
  copies: Array<{ destinationId: string; status: 'success' | 'failed'; errorCode: BackupErrorCode | null }>;
}

type RestoreSource = { runId: string } | { file: string };

/** Connection values of an SMB destination form, already validated (backupDestinationRequest). */
export interface DestinationInput {
  host: string;
  share: string;
  path: string;
  domain: string;
  username: string;
  /** Empty, null or omitted = keep the stored one (only allowed for the same server, share and account). */
  password?: string | null | undefined;
}

/** A form value the service refuses: shown next to `field` as the translated `key`. */
export class DestinationInputError extends Error {
  constructor(
    readonly field: 'password' | 'name',
    readonly key: string,
  ) {
    super(key);
    this.name = 'DestinationInputError';
  }
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** spuntino-20261215-033000-scheduled.tar.age, in the server's local time. */
export function backupFileName(at: Date, trigger: BackupTrigger): string {
  const date = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
  return `spuntino-${date}-${time}-${trigger}${ARCHIVE_EXT}`;
}

const SAFE_FILE = /^spuntino-\d{8}-\d{6}-[a-z_]+\.tar\.age$/;

export class BackupService {
  readonly keys: AgeKeyPair;
  private readonly tools: ToolsConfig;
  private readonly smb: SmbClient;
  private readonly now: () => Date;
  private maintenance: { since: Date; reason: string } | null = null;
  private readonly restores = new Map<string, RestoreStatus>();
  private running = 0;

  constructor(private readonly deps: BackupServiceDeps) {
    this.keys = deriveAgeKeyPair(deps.secretKey);
    this.tools = { databaseUrl: deps.databaseUrl, dockerContainer: deps.dockerContainer };
    this.now = deps.now ?? (() => new Date());
    this.smb = deps.smb ?? createSmbClient({ dockerContainer: deps.smbDockerContainer });
  }

  /** True while a restore runs in this process: the API answers 503. */
  inMaintenance(): boolean {
    return this.maintenance !== null;
  }

  restoreStatus(id: string): RestoreStatus | undefined {
    return this.restores.get(id);
  }

  // ─── Lock ──────────────────────────────────────────────────────────────────
  /**
   * Holds a transaction-level advisory lock for the whole operation: works across processes (server, CLI,
   * systemd timer) and is released automatically if the process dies. Throws BackupError('busy').
   */
  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    return this.deps.db.transaction(async (tx) => {
      const rows = (await tx.execute(LOCK_SQL)) as unknown as Array<{ ok: boolean }>;
      if (!rows[0]?.ok) throw new BackupError('busy');
      this.running++;
      try {
        return await fn();
      } finally {
        this.running--;
      }
    });
  }

  /** Makes sure the local destination row exists and points at BACKUP_DIR. */
  async localDestinationId(): Promise<string> {
    const [row] = await this.deps.db
      .select({ id: backupDestinations.id, localPath: backupDestinations.localPath })
      .from(backupDestinations)
      .where(eq(backupDestinations.name, LOCAL_DESTINATION));
    if (row) {
      if (row.localPath !== this.deps.backupDir) {
        await this.deps.db
          .update(backupDestinations)
          .set({ localPath: this.deps.backupDir })
          .where(eq(backupDestinations.id, row.id));
      }
      return row.id;
    }
    const [created] = await this.deps.db
      .insert(backupDestinations)
      .values({ kind: 'local', name: LOCAL_DESTINATION, localPath: this.deps.backupDir })
      .onConflictDoNothing()
      .returning({ id: backupDestinations.id });
    if (created) return created.id;
    return this.localDestinationId();
  }

  // ─── Settings & overview ───────────────────────────────────────────────────
  async loadSettings(): Promise<BackupSettingsDto & { updatedAt: Date }> {
    let [row] = await this.deps.db.select().from(backupSettings).where(eq(backupSettings.id, 1));
    if (!row) {
      [row] = await this.deps.db.insert(backupSettings).values({ id: 1 }).onConflictDoNothing().returning();
      if (!row) [row] = await this.deps.db.select().from(backupSettings).where(eq(backupSettings.id, 1));
    }
    const r = row!;
    return {
      enabled: r.enabled,
      frequency: r.frequency,
      timeLocal: r.timeLocal,
      weekday: r.weekday,
      keepLast: r.keepLast,
      updatedAt: r.updatedAt,
    };
  }

  async saveSettings(s: BackupSettingsDto): Promise<void> {
    await this.loadSettings();
    await this.deps.db
      .update(backupSettings)
      .set({ ...s, weekday: s.frequency === 'weekly' ? s.weekday : null, updatedAt: this.now() })
      .where(eq(backupSettings.id, 1));
  }

  private toDto(r: typeof backupRuns.$inferSelect, copies: Array<BackupCopyDto & { usable: boolean }>): BackupRunDto {
    const local = r.status === 'success' && r.fileName !== null && existsSync(this.filePath(r.fileName));
    return {
      id: r.id,
      trigger: r.trigger,
      status: r.status,
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
      fileName: r.fileName,
      sizeBytes: r.sizeBytes,
      appVersion: r.appVersion,
      errorCode: (r.errorCode as BackupErrorCode | null) ?? null,
      local,
      copies: copies.map(({ usable: _u, ...c }) => c),
      available: r.status === 'success' && (local || copies.some((c) => c.usable)),
    };
  }

  private filePath(fileName: string): string {
    if (!SAFE_FILE.test(fileName)) throw new BackupError('not_found', 'nome file non valido');
    return path.join(this.deps.backupDir, fileName);
  }

  async overview(): Promise<BackupOverview> {
    const settings = await this.loadSettings();
    const runs = await this.deps.db
      .select()
      .from(backupRuns)
      .orderBy(desc(backupRuns.startedAt))
      .limit(BACKUP_HISTORY_LIMIT);
    let freeBytes: number | null = null;
    try {
      await mkdir(this.deps.backupDir, { recursive: true });
      const fs = await statfs(this.deps.backupDir);
      freeBytes = Number(fs.bavail) * Number(fs.bsize);
    } catch {
      // Free space is only informative: unknown on file systems that do not report it.
    }
    const { updatedAt: _ignored, ...dto } = settings;
    const destinations = await this.smbDestinations();
    const names = new Map(destinations.map((d) => [d.id, d]));
    const copyRows = runs.length
      ? await this.deps.db
          .select()
          .from(backupCopies)
          .where(
            inArray(
              backupCopies.runId,
              runs.map((r) => r.id),
            ),
          )
      : [];
    const copiesOf = (runId: string) =>
      copyRows
        .filter((c) => c.runId === runId && names.has(c.destinationId))
        .map((c) => {
          const dest = names.get(c.destinationId)!;
          return {
            destinationId: c.destinationId,
            destinationName: dest.name,
            status: c.status,
            errorCode: (c.errorCode as BackupErrorCode | null) ?? null,
            usable: c.status === 'success' && dest.enabled,
          };
        });
    return {
      settings: dto,
      nextRunAt: settings.enabled ? nextSlot(settings, this.now()).toISOString() : null,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      destination: { path: this.deps.backupDir, freeBytes },
      destinations: destinations.map((d) => this.destinationDto(d)),
      running: this.running > 0 || runs.some((r) => r.status === 'running'),
      runs: runs.map((r) => this.toDto(r, copiesOf(r.id))),
    };
  }

  /**
   * The archive of a successful run, for downloads and restores: the local file, or else a verified copy
   * fetched from an active NAS into `fetchDir` (the caller removes it with `cleanup`). Checked against the
   * run's SHA-256 either way.
   */
  async runFile(
    runId: string,
    fetchDir?: string,
  ): Promise<{ file: string; fileName: string; sizeBytes: number; cleanup: () => Promise<void> }> {
    const [run] = await this.deps.db.select().from(backupRuns).where(eq(backupRuns.id, runId));
    if (!run || run.status !== 'success' || !run.fileName) throw new BackupError('not_found');
    const fileName = run.fileName;
    const local = this.filePath(fileName);
    const info = await stat(local).catch(() => null);
    const nothing = async () => {};
    if (info) {
      if (run.sha256 && run.sha256 !== (await sha256File(local))) throw new BackupError('checksum');
      return { file: local, fileName, sizeBytes: info.size, cleanup: nothing };
    }
    // Not here any more: the newest verified copy on an active NAS.
    const copies = await this.deps.db
      .select({ destination: backupDestinations })
      .from(backupCopies)
      .innerJoin(backupDestinations, eq(backupCopies.destinationId, backupDestinations.id))
      .where(
        and(
          eq(backupCopies.runId, runId),
          eq(backupCopies.status, 'success'),
          eq(backupDestinations.enabled, true),
          eq(backupDestinations.kind, 'smb'),
        ),
      );
    if (copies.length === 0) throw new BackupError('not_found', 'file non più presente');
    const dir = fetchDir ?? this.deps.backupDir;
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `.fetch-${randomUUID()}${ARCHIVE_EXT}`);
    const cleanup = () => rm(file, { force: true });
    let lastError: unknown = new BackupError('not_found');
    for (const { destination } of copies) {
      try {
        await withRetry(() => this.smb.download(this.target(destination), fileName, createWriteStream(file)), {
          baseDelayMs: this.deps.retryDelayMs ?? 2000,
        });
        if (run.sha256 && run.sha256 !== (await sha256File(file)))
          throw new BackupError('checksum', 'copia NAS alterata');
        return { file, fileName, sizeBytes: (await stat(file)).size, cleanup };
      } catch (err) {
        lastError = err;
        this.deps.logger.warn(
          { runId, destination: destination.name, err: classifyError(err).code },
          'copia NAS non scaricata',
        );
        await cleanup();
      }
    }
    throw classifyError(lastError);
  }

  /** Whether a run can be downloaded or restored, without fetching anything from the NAS. */
  async hasFile(runId: string): Promise<boolean> {
    const [run] = await this.deps.db.select().from(backupRuns).where(eq(backupRuns.id, runId));
    if (!run || run.status !== 'success' || !run.fileName || !SAFE_FILE.test(run.fileName)) return false;
    if (existsSync(this.filePath(run.fileName))) return true;
    const [copy] = await this.deps.db
      .select({ id: backupCopies.id })
      .from(backupCopies)
      .innerJoin(backupDestinations, eq(backupCopies.destinationId, backupDestinations.id))
      .where(
        and(eq(backupCopies.runId, runId), eq(backupCopies.status, 'success'), eq(backupDestinations.enabled, true)),
      )
      .limit(1);
    return Boolean(copy);
  }

  // ─── SMB/NAS destinations ──────────────────────────────────────────────────
  private async smbDestinations() {
    return this.deps.db
      .select()
      .from(backupDestinations)
      .where(eq(backupDestinations.kind, 'smb'))
      .orderBy(backupDestinations.name);
  }

  private destinationDto(d: typeof backupDestinations.$inferSelect): BackupDestinationDto {
    return {
      id: d.id,
      name: d.name,
      host: d.smbHost ?? '',
      share: d.smbShare ?? '',
      path: d.smbPath ?? '',
      domain: d.smbDomain ?? '',
      username: d.smbUsername ?? '',
      passwordSet: d.smbPasswordEnc !== null,
      enabled: d.enabled,
      lastTestAt: d.lastTestAt?.toISOString() ?? null,
      lastTestOk: d.lastTestOk,
      lastTestError: (d.lastTestError as BackupErrorCode | null) ?? null,
    };
  }

  /** Connection values of a saved destination, with the password decrypted (in memory only). */
  private target(d: typeof backupDestinations.$inferSelect): SmbTarget {
    if (d.kind !== 'smb' || !d.smbHost || !d.smbShare) throw new BackupError('not_found', 'destinazione non SMB');
    return {
      host: d.smbHost,
      share: d.smbShare,
      path: d.smbPath ?? '',
      domain: d.smbDomain ?? '',
      username: d.smbUsername ?? '',
      password: d.smbPasswordEnc ? decrypt(this.deps.secretKey, d.smbPasswordEnc) : '',
    };
  }

  async destination(id: string) {
    const [row] = await this.deps.db
      .select()
      .from(backupDestinations)
      .where(and(eq(backupDestinations.id, id), eq(backupDestinations.kind, 'smb')));
    return row ?? null;
  }

  /**
   * Password to use for a form: the typed one, or the stored one when the connection still points at the same
   * place. Changing host, share, user or domain needs the password again, so a stored password is never sent
   * to a new server (DestinationInputError on field "password").
   */
  private async resolvePassword(id: string | null | undefined, input: DestinationInput): Promise<string> {
    if (input.password) return input.password;
    const row = id ? await this.destination(id) : null;
    if (!row?.smbPasswordEnc) throw new DestinationInputError('password', 'admin.errors.smb_password');
    const same =
      row.smbHost === input.host &&
      row.smbShare === input.share &&
      (row.smbUsername ?? '') === input.username &&
      (row.smbDomain ?? '') === input.domain;
    if (!same) throw new DestinationInputError('password', 'admin.errors.smb_password_again');
    return decrypt(this.deps.secretKey, row.smbPasswordEnc);
  }

  async createDestination(input: DestinationInput & { name: string; enabled: boolean }): Promise<BackupDestinationDto> {
    const password = await this.resolvePassword(null, input);
    const [row] = await this.deps.db
      .insert(backupDestinations)
      .values({ kind: 'smb', ...this.columns(input), smbPasswordEnc: encrypt(this.deps.secretKey, password) })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new DestinationInputError('name', 'admin.errors.smb_name_taken');
    return this.destinationDto(row);
  }

  async updateDestination(
    id: string,
    input: DestinationInput & { name: string; enabled: boolean },
  ): Promise<{ dto: BackupDestinationDto; changed: string[] } | null> {
    const before = await this.destination(id);
    if (!before) return null;
    const password = await this.resolvePassword(id, input);
    const values = {
      ...this.columns(input),
      smbPasswordEnc: encrypt(this.deps.secretKey, password),
      updatedAt: this.now(),
    };
    const conflict = await this.deps.db
      .select({ id: backupDestinations.id })
      .from(backupDestinations)
      .where(eq(backupDestinations.name, values.name));
    if (conflict.some((c) => c.id !== id)) throw new DestinationInputError('name', 'admin.errors.smb_name_taken');
    const [row] = await this.deps.db
      .update(backupDestinations)
      .set(values)
      .where(eq(backupDestinations.id, id))
      .returning();
    const changed = (['name', 'enabled', 'smbHost', 'smbShare', 'smbPath', 'smbDomain', 'smbUsername'] as const).filter(
      (k) => before[k] !== values[k],
    ) as string[];
    if (input.password) changed.push('password');
    return { dto: this.destinationDto(row!), changed };
  }

  /** Removes the destination and its copy records. Files already on the NAS stay there. */
  async deleteDestination(id: string): Promise<boolean> {
    const rows = await this.deps.db
      .delete(backupDestinations)
      .where(and(eq(backupDestinations.id, id), eq(backupDestinations.kind, 'smb')))
      .returning({ id: backupDestinations.id });
    return rows.length > 0;
  }

  /** "Testa connessione": login, write, read back, delete within 10 s. Records the result on a saved one. */
  async testDestination(id: string | null | undefined, input: DestinationInput): Promise<BackupErrorCode | null> {
    if (id && !(await this.destination(id))) throw new BackupError('not_found');
    const password = await this.resolvePassword(id, input);
    let error: BackupErrorCode | null = null;
    try {
      await this.smb.test({ ...input, password });
    } catch (err) {
      const e = classifyError(err);
      error = e.code;
      this.deps.logger.warn(
        { destinationId: id ?? null, code: e.code, detail: e.detail },
        'test della destinazione non riuscito',
      );
    }
    if (id) {
      await this.deps.db
        .update(backupDestinations)
        .set({ lastTestAt: this.now(), lastTestOk: error === null, lastTestError: error })
        .where(eq(backupDestinations.id, id));
    }
    return error;
  }

  private columns(input: DestinationInput & { name: string; enabled: boolean }) {
    return {
      name: input.name,
      enabled: input.enabled,
      smbHost: input.host,
      smbShare: input.share,
      smbPath: input.path,
      smbDomain: input.domain || null,
      smbUsername: input.username,
    };
  }

  /** Copies a finished backup to every active NAS, with up to 3 attempts for network errors. */
  private async copyToDestinations(
    runId: string,
    file: string,
    fileName: string,
    sha256: string,
  ): Promise<BackupOutcome['copies']> {
    const destinations = (await this.smbDestinations()).filter((d) => d.enabled);
    const results: BackupOutcome['copies'] = [];
    for (const dest of destinations) {
      const [copy] = await this.deps.db
        .insert(backupCopies)
        .values({ runId, destinationId: dest.id, startedAt: this.now() })
        .returning({ id: backupCopies.id });
      let attempts = 0;
      try {
        await withRetry(
          async () => {
            attempts++;
            await this.smb.upload(this.target(dest), file, fileName, sha256);
          },
          { baseDelayMs: this.deps.retryDelayMs ?? 2000 },
        );
        await this.deps.db
          .update(backupCopies)
          .set({ status: 'success', verifiedAt: this.now(), attempts })
          .where(eq(backupCopies.id, copy!.id));
        results.push({ destinationId: dest.id, status: 'success', errorCode: null });
      } catch (err) {
        const e = classifyError(err);
        this.deps.logger.error(
          { runId, destination: dest.name, code: e.code, detail: e.detail, attempts },
          'copia sul NAS non riuscita',
        );
        await this.deps.db
          .update(backupCopies)
          .set({ status: 'failed', attempts, errorCode: e.code })
          .where(eq(backupCopies.id, copy!.id));
        results.push({ destinationId: dest.id, status: 'failed', errorCode: e.code });
      }
    }
    return results;
  }

  // ─── Backup ────────────────────────────────────────────────────────────────
  /**
   * Starts a backup. Resolves as soon as the lock is held and the run row exists (so the API can answer 202);
   * `done` settles when it is finished. Rejects with BackupError('busy') when another backup or restore runs.
   */
  backup(opts: { trigger: BackupTrigger; startedBy?: string | null }): Promise<{
    runId: string;
    done: Promise<BackupOutcome>;
  }> {
    return new Promise((resolve, reject) => {
      let started = false;
      const done = this.withLock(async () => {
        const runId = await this.insertRun(opts.trigger, opts.startedBy ?? null);
        started = true;
        const outcome = this.performBackup(runId, opts.trigger, opts.startedBy ?? null);
        resolve({ runId, done: afterUnlock(outcome, done) });
        return outcome;
      });
      done.catch((err: unknown) => {
        if (!started) reject(classifyError(err));
        else this.deps.logger.error({ err }, 'backup: errore inatteso');
      });
    });
  }

  private async insertRun(trigger: BackupTrigger, startedBy: string | null): Promise<string> {
    const destinationId = await this.localDestinationId();
    const [row] = await this.deps.db
      .insert(backupRuns)
      .values({
        trigger,
        startedBy,
        destinationId,
        startedAt: this.now(),
        appVersion: APP_VERSION,
        schemaVersion: latestSchemaVersion(this.deps.migrationsDir),
      })
      .returning({ id: backupRuns.id });
    return row!.id;
  }

  /** Runs inside the lock. Never throws: the outcome is written to backup_runs and the audit log. */
  /**
   * Names have one-second resolution: two backups in the same second (a manual one right after another, the
   * safety copy of a restore) would share a file, and retention or the NAS would then lose both. Moves on by a
   * second until the name is free, here and among the runs (whose file may now be only on a NAS).
   */
  private async freeFileName(at: Date, trigger: BackupTrigger): Promise<string> {
    for (let i = 0; ; i++) {
      const name = backupFileName(new Date(at.getTime() + i * 1000), trigger);
      if (existsSync(this.filePath(name))) continue;
      const [taken] = await this.deps.db
        .select({ id: backupRuns.id })
        .from(backupRuns)
        .where(eq(backupRuns.fileName, name))
        .limit(1);
      if (!taken) return name;
    }
  }

  /** `retention: false` for the safety copy of a restore: pruning then could delete the backup being restored. */
  private async performBackup(
    runId: string,
    trigger: BackupTrigger,
    actorId: string | null,
    { retention = true }: { retention?: boolean } = {},
  ): Promise<BackupOutcome> {
    const { backupDir, uploadsDir } = this.deps;
    const startedAt = this.now();
    const staging = path.join(backupDir, `.staging-${runId}`);
    const fileName = await this.freeFileName(startedAt, trigger);
    const finalFile = path.join(backupDir, fileName);
    const partFile = `${finalFile}.part`;
    try {
      await mkdir(staging, { recursive: true });
      await mkdir(uploadsDir, { recursive: true });
      const dumpFile = path.join(staging, DUMP);

      // 1. Consistent snapshot of the database (sessions and login throttling are not worth restoring).
      await runPipeline(
        [
          {
            step: pgStep(this.tools, 'pg_dump', [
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
      const list = await runPipeline(
        [{ step: pgStep(this.tools, 'pg_restore', ['--list']), failCode: 'verify_failed' }],
        {
          input: createReadStream(dumpFile),
          timeoutMs: HOUR,
        },
      );
      if (!/TABLE DATA public users /.test(list)) throw new BackupError('verify_failed', 'tabella users assente');

      const manifest: Manifest = {
        format: ARCHIVE_FORMAT,
        app: 'spuntino',
        appVersion: APP_VERSION,
        schemaVersion: latestSchemaVersion(this.deps.migrationsDir),
        createdAt: startedAt.toISOString(),
        trigger,
        dumpSha256: await sha256File(dumpFile),
        dumpBytes: (await stat(dumpFile)).size,
        uploadsEntry: path.basename(uploadsDir),
      };
      await writeFile(path.join(staging, MANIFEST), JSON.stringify(manifest, null, 2));

      // 3. tar + age, written under a temporary name and renamed only when complete.
      await createArchive({ stagingDir: staging, uploadsDir, recipient: this.keys.recipient, outFile: partFile });
      await rename(partFile, finalFile);

      // 4. Read it back: decrypt with our key and list the contents.
      await verifyArchive(finalFile, this.keys.identity);

      const sizeBytes = (await stat(finalFile)).size;
      const sha256 = await sha256File(finalFile);
      await this.deps.db
        .update(backupRuns)
        .set({ status: 'success', finishedAt: this.now(), fileName, sizeBytes, sha256 })
        .where(eq(backupRuns.id, runId));
      // 5. Copies on the NAS (3-2-1). The safety copy of a restore stays local: a NAS that is down must
      //    not block or slow down a restore. A failed copy does not fail the backup: it is reported apart.
      const copies = trigger === 'pre_restore' ? [] : await this.copyToDestinations(runId, finalFile, fileName, sha256);
      if (retention) await this.applyRetention();
      const failedCopies = copies.filter((c) => c.status === 'failed').length;
      await audit(this.deps.db, {
        actorId,
        action: 'backup.created',
        targetType: 'backup',
        targetId: runId,
        result: failedCopies > 0 ? 'error' : 'ok',
        metadata: { trigger, fileName, sizeBytes, copies: copies.length, failedCopies },
        at: this.now(),
      });
      this.deps.logger.info(
        { runId, trigger, fileName, sizeBytes, copies: copies.length, failedCopies },
        'backup completato',
      );
      return { runId, status: 'success', errorCode: null, fileName, copies };
    } catch (err) {
      const e = classifyError(err);
      this.deps.logger.error({ runId, trigger, code: e.code, detail: e.detail }, 'backup non riuscito');
      await rm(partFile, { force: true }).catch(() => {});
      await rm(finalFile, { force: true }).catch(() => {});
      await this.deps.db
        .update(backupRuns)
        .set({ status: 'failed', finishedAt: this.now(), errorCode: e.code, errorMessage: null })
        .where(eq(backupRuns.id, runId))
        .catch(() => {});
      await audit(this.deps.db, {
        actorId,
        action: 'backup.failed',
        targetType: 'backup',
        targetId: runId,
        result: 'error',
        metadata: { trigger, error: e.code },
        at: this.now(),
      }).catch(() => {});
      return { runId, status: 'failed', errorCode: e.code, fileName: null, copies: [] };
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Keeps the newest `keepLast` successful backups on each destination: locally, and on every active NAS
   * among its verified copies. A run leaves the history once no copy of it is left anywhere. Failed runs
   * leave the history after 90 days. A NAS that cannot be reached keeps its old copies until the next time.
   */
  async applyRetention(): Promise<number> {
    const { keepLast } = await this.loadSettings();
    const destinationId = await this.localDestinationId();
    const old = await this.deps.db
      .select({ id: backupRuns.id, fileName: backupRuns.fileName })
      .from(backupRuns)
      .where(and(eq(backupRuns.status, 'success'), eq(backupRuns.destinationId, destinationId)))
      .orderBy(desc(backupRuns.startedAt))
      .offset(keepLast);
    for (const run of old) {
      if (run.fileName) await rm(this.filePath(run.fileName), { force: true });
    }

    for (const dest of (await this.smbDestinations()).filter((d) => d.enabled)) {
      const extra = await this.deps.db
        .select({ copyId: backupCopies.id, fileName: backupRuns.fileName })
        .from(backupCopies)
        .innerJoin(backupRuns, eq(backupCopies.runId, backupRuns.id))
        .where(and(eq(backupCopies.destinationId, dest.id), eq(backupCopies.status, 'success')))
        .orderBy(desc(backupRuns.startedAt))
        .offset(keepLast);
      for (const copy of extra) {
        try {
          if (copy.fileName) await this.smb.remove(this.target(dest), copy.fileName);
          await this.deps.db.delete(backupCopies).where(eq(backupCopies.id, copy.copyId));
        } catch (err) {
          this.deps.logger.warn(
            { destination: dest.name, code: classifyError(err).code },
            'copia vecchia sul NAS non rimossa',
          );
          break; // unreachable now: try again after the next backup
        }
      }
    }

    // Runs with no file left: not here (beyond the limit) and no verified copy on any NAS.
    if (old.length > 0) {
      const withCopies = await this.deps.db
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
      if (gone.length > 0) await this.deps.db.delete(backupRuns).where(inArray(backupRuns.id, gone));
    }
    await this.deps.db
      .delete(backupRuns)
      .where(
        and(
          eq(backupRuns.status, 'failed'),
          lt(backupRuns.startedAt, new Date(this.now().getTime() - FAILED_RUNS_KEEP_DAYS * 86_400_000)),
        ),
      );
    return old.length;
  }

  /**
   * Cleans up after a crash, when nobody holds the lock (no backup or restore can be running anywhere):
   * runs left "running" become "interrupted", and a maintenance flag left by a restore is cleared, otherwise
   * the API would answer 503 forever. Runs at server start and at every scheduler check. Returns the runs fixed.
   */
  async markInterrupted(): Promise<number> {
    try {
      return await this.withLock(async () => {
        const rows = await this.deps.db
          .update(backupRuns)
          .set({ status: 'failed', finishedAt: this.now(), errorCode: 'interrupted' })
          .where(eq(backupRuns.status, 'running'))
          .returning({ id: backupRuns.id });
        await this.deps.db
          .update(backupCopies)
          .set({ status: 'failed', errorCode: 'interrupted' })
          .where(eq(backupCopies.status, 'running'));
        const cleared = await this.deps.db
          .update(appSettings)
          .set({ maintenanceSince: null, maintenanceReason: null })
          .where(and(eq(appSettings.id, 1), isNotNull(appSettings.maintenanceSince)))
          .returning({ id: appSettings.id });
        if (cleared.length > 0)
          this.deps.logger.warn({}, 'manutenzione rimasta attiva dopo un ripristino interrotto: disattivata');
        return rows.length;
      });
    } catch (err) {
      if (err instanceof BackupError && err.code === 'busy') return 0;
      throw err;
    }
  }

  /** One scheduler check: starts the scheduled backup when it is due. Returns the run id, if any. */
  async tick(): Promise<string | null> {
    const settings = await this.loadSettings();
    if (!settings.enabled) return null;
    const [last] = await this.deps.db
      .select({ startedAt: backupRuns.startedAt })
      .from(backupRuns)
      .where(eq(backupRuns.trigger, 'scheduled'))
      .orderBy(desc(backupRuns.startedAt))
      .limit(1);
    const due = isDue(settings, {
      now: this.now(),
      settingsUpdatedAt: settings.updatedAt,
      lastScheduledStart: last?.startedAt ?? null,
    });
    if (!due) return null;
    try {
      const { runId, done } = await this.backup({ trigger: 'scheduled' });
      await done;
      return runId;
    } catch (err) {
      if (err instanceof BackupError && err.code === 'busy') return null;
      throw err;
    }
  }

  // ─── Restore ───────────────────────────────────────────────────────────────
  /**
   * Starts a restore (docs/analisi.md §22.12). Resolves once the lock is held; `done` settles at the end.
   * Steps: pre_restore backup → maintenance (API 503) → decrypt, check entries, manifest and checksums →
   * clean + restore in ONE transaction (a failure changes nothing) → migrations if the backup is older →
   * backup history kept as it is now → uploads folder swapped → all sessions revoked → audit → maintenance off.
   */
  restore(
    source: RestoreSource,
    opts: { actorId: string | null; ipPrefix?: string | null } = { actorId: null },
  ): Promise<{ restoreId: string; done: Promise<RestoreStatus> }> {
    const restoreId = randomUUID();
    return new Promise((resolve, reject) => {
      let started = false;
      const done = this.withLock(async () => {
        started = true;
        this.setRestoreStatus(restoreId, { status: 'running', errorCode: null, committed: false });
        const outcome = this.performRestore(restoreId, source, opts);
        resolve({ restoreId, done: afterUnlock(outcome, done) });
        return outcome;
      });
      done.catch((err: unknown) => {
        if (!started) reject(classifyError(err));
        else this.deps.logger.error({ err }, 'ripristino: errore inatteso');
      });
    });
  }

  private setRestoreStatus(id: string, status: RestoreStatus): void {
    this.restores.set(id, status);
    while (this.restores.size > RESTORE_STATUS_KEEP) this.restores.delete(this.restores.keys().next().value!);
  }

  private async setMaintenance(on: boolean): Promise<void> {
    this.maintenance = on ? { since: this.now(), reason: 'restore' } : null;
    await this.deps.db
      .update(appSettings)
      .set(
        on
          ? { maintenanceSince: this.now(), maintenanceReason: 'restore' }
          : { maintenanceSince: null, maintenanceReason: null },
      )
      .where(eq(appSettings.id, 1));
  }

  private async performRestore(
    restoreId: string,
    source: RestoreSource,
    opts: { actorId: string | null; ipPrefix?: string | null },
  ): Promise<RestoreStatus> {
    const { db, uploadsDir, logger } = this.deps;
    const staging = path.join(path.dirname(uploadsDir), `.spuntino-restore-${restoreId}`);
    let file: string;
    let label: string;
    let committed = false;
    let cleanupSource = async () => {};
    try {
      if ('runId' in source) {
        // Local file or, when gone, a verified copy from the NAS (fetched before anything changes).
        const run = await this.runFile(source.runId);
        cleanupSource = run.cleanup;
        file = run.file;
        label = run.fileName;
      } else {
        file = source.file;
        label = path.basename(source.file);
        if (!existsSync(file)) throw new BackupError('not_found');
      }

      // A safety copy of the current state first: if it fails, nothing else happens.
      const preRunId = await this.insertRun('pre_restore', opts.actorId);
      const pre = await this.performBackup(preRunId, 'pre_restore', opts.actorId, { retention: false });
      if (pre.status !== 'success')
        throw new BackupError(pre.errorCode ?? 'unknown', 'backup di sicurezza non riuscito');

      await this.setMaintenance(true);
      await rm(staging, { recursive: true, force: true });
      await mkdir(staging, { recursive: true });
      const { uploadsEntry } = await extractArchive(file, this.keys.identity, staging);

      const manifest = JSON.parse(await readFile(path.join(staging, MANIFEST), 'utf8')) as Manifest;
      if (manifest.app !== 'spuntino' || manifest.format !== ARCHIVE_FORMAT) throw new BackupError('invalid_archive');
      const dumpFile = path.join(staging, DUMP);
      if ((await sha256File(dumpFile)) !== manifest.dumpSha256) throw new BackupError('checksum', 'dump alterato');
      const current = latestSchemaVersion(this.deps.migrationsDir);
      const order = compareSchemaVersions(manifest.schemaVersion, current);
      if (order > 0) throw new BackupError('schema_newer', `${manifest.schemaVersion} > ${current}`);
      if (uploadsEntry !== null && uploadsEntry !== manifest.uploadsEntry) throw new BackupError('invalid_archive');

      // The backup history describes files on this server, not in the archive: keep it as it is now.
      const keep = {
        destinations: await db.select().from(backupDestinations),
        settings: await db.select().from(backupSettings),
        runs: await db.select().from(backupRuns),
        copies: await db.select().from(backupCopies),
      };

      // SQL script from the dump, then BEGIN + clean + script + COMMIT through psql. If the input is cut
      // short (crash, kill) psql never sees COMMIT and PostgreSQL rolls everything back.
      const scriptFile = path.join(staging, 'restore.sql');
      await runPipeline(
        [
          {
            step: pgStep(this.tools, 'pg_restore', ['-f', '-', '--no-owner', '--no-privileges', '--no-comments']),
            failCode: 'database',
          },
        ],
        { input: createReadStream(dumpFile), output: createWriteStream(scriptFile), timeoutMs: 2 * HOUR },
      );
      const input = Readable.from(
        (async function* () {
          yield 'BEGIN;\n';
          yield CLEAN_SQL;
          for await (const chunk of createReadStream(scriptFile)) yield chunk as Buffer;
          yield '\nCOMMIT;\n';
        })(),
      );
      await runPipeline(
        [{ step: pgStep(this.tools, 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', '-']), failCode: 'database' }],
        { input, timeoutMs: 2 * HOUR },
      );
      committed = true;

      // From here on the database IS the backup: a failure is reported as such (committed: true).
      const migrated = order < 0;
      if (migrated) await (this.deps.migrate ?? runMigrations)(this.deps.databaseUrl);

      // Best effort: a failure here leaves a usable app, so it is logged and the restore goes on.
      const bestEffort = async (what: string, fn: () => Promise<unknown>) => {
        try {
          await fn();
        } catch (err) {
          logger.error({ restoreId, err }, `ripristino: ${what} non riuscito`);
        }
      };
      await bestEffort('ripristino della cronologia dei backup', () =>
        db.transaction(async (tx) => {
          // Children first, parents back first (foreign keys): copies → runs → destinations.
          await tx.delete(backupCopies);
          await tx.delete(backupRuns);
          await tx.delete(backupSettings);
          await tx.delete(backupDestinations);
          if (keep.destinations.length) await tx.insert(backupDestinations).values(keep.destinations);
          if (keep.settings.length) await tx.insert(backupSettings).values(keep.settings);
          if (keep.runs.length) await tx.insert(backupRuns).values(keep.runs);
          if (keep.copies.length) await tx.insert(backupCopies).values(keep.copies);
        }),
      );

      // Photos: swap folders (same file system, so rename is atomic per folder).
      const restoredUploads = path.join(staging, manifest.uploadsEntry);
      if (!existsSync(restoredUploads)) await mkdir(restoredUploads, { recursive: true });
      const previous = `${uploadsDir}.pre-restore-${restoreId}`;
      if (existsSync(uploadsDir)) await rename(uploadsDir, previous);
      await rename(restoredUploads, uploadsDir);
      await rm(previous, { recursive: true, force: true });

      // The venues are not in the backup: every picked region is imported again.
      if (this.deps.overture) await bestEffort('dati Overture', () => this.deps.overture!.resetAfterRestore());

      // Everyone signs in again (the restored sessions table is empty anyway).
      await bestEffort('chiusura delle sessioni', () => db.delete(sessions));
      await bestEffort('registro', () =>
        audit(db, {
          actorId: opts.actorId,
          action: 'backup.restored',
          targetType: 'backup',
          targetId: null,
          ipPrefix: opts.ipPrefix ?? null,
          metadata: { fileName: label, schemaVersion: manifest.schemaVersion, migrated },
          at: this.now(),
        }),
      );
      logger.info({ restoreId, fileName: label, migrated }, 'ripristino completato');
      const status: RestoreStatus = { status: 'success', errorCode: null, committed: true };
      this.setRestoreStatus(restoreId, status);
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
        at: this.now(),
      }).catch(() => {});
      const status: RestoreStatus = { status: 'failed', errorCode: e.code, committed };
      this.setRestoreStatus(restoreId, status);
      return status;
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => {});
      await cleanupSource().catch(() => {});
      await this.setMaintenance(false).catch((err: unknown) => logger.error({ err }, 'manutenzione non disattivata'));
      // Pruning skipped for the safety copy happens now, when the archive is no longer needed.
      await this.applyRetention().catch((err: unknown) => logger.error({ err }, 'pulizia dei backup non riuscita'));
    }
  }
}

/** Checks the scheduler once a minute (first check after `firstDelayMs`). Returns a stop function. */
export function startBackupScheduler(
  service: BackupService,
  logger: Pick<Logger, 'error'>,
  opts: { intervalMs?: number; firstDelayMs?: number } = {},
): () => void {
  const { intervalMs = 60_000, firstDelayMs = 30_000 } = opts;
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      // Also clears what a crashed backup or restore (here or in the CLI) left behind.
      await service.markInterrupted();
      await service.tick();
    } catch (err) {
      logger.error({ err }, 'pianificazione dei backup non riuscita');
    } finally {
      busy = false;
    }
  };
  let interval: NodeJS.Timeout | undefined;
  const first = setTimeout(() => {
    void check();
    interval = setInterval(() => void check(), intervalMs);
    interval.unref();
  }, firstDelayMs);
  first.unref();
  return () => {
    clearTimeout(first);
    if (interval) clearInterval(interval);
  };
}
