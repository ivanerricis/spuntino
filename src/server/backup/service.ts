import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { z } from 'zod';
import {
  BACKUP_HISTORY_LIMIT,
  parseRcloneSection,
  type backupDestinationRequest,
  type backupDestinationTestRequest,
  type BackupCopyDto,
  type BackupDestinationDto,
  type BackupErrorCode,
  type BackupOverview,
  type BackupRunDto,
  type BackupSettingsDto,
  type BackupTrigger,
  type CloudBackend,
  type RestoreStatus,
} from '@shared/backup';
import { audit } from '../audit/audit';
import type { Database } from '../db/client';
import { runMigrations } from '../db/migrate';
import { decrypt, encrypt } from '../auth/secret-box';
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
import { resetRegions, type OvertureService } from '../overture/service';
import { APP_VERSION } from '../version';
import { deriveAgeKeyPair, type AgeKeyPair } from './age-key';
import {
  ARCHIVE_EXT,
  ARCHIVE_FORMAT,
  DUMP,
  FilesChangedError,
  MANIFEST,
  createArchive,
  extractArchive,
  sha256File,
  verifyArchive,
  type Manifest,
} from './archive';
import { LOCK_SQL, PREVIOUS_UPLOADS, RESTORE_STAGING } from './lock';
import { createCloudClient, type CloudClient, type CloudTarget } from './rclone';
import { compareSchemaVersions, isDue, latestSchemaVersion, nextSlot } from './schedule';
import { createSmbClient, withRetry, type SmbClient, type SmbTarget, type UploadState } from './smb';
import { BackupError, classifyError, pgStep, runPipeline, type ToolsConfig } from './tools';

const HOUR = 60 * 60 * 1000;
/** How long the API of another process may go on trusting its last read of the maintenance flag. */
export const MAINTENANCE_FLAG_CACHE_MS = 2000;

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
/** Safety copies made before a restore, kept on top of `keepLast`: failed restores must not push out real backups. */
const SAFETY_COPIES_KEEP = 3;
const RESTORE_STATUS_KEEP = 20;
/** Rows per INSERT when audit entries are written back: PostgreSQL allows 65534 parameters per statement. */
const AUDIT_INSERT_CHUNK = 1000;
/** Remote copies being downloaded do not hold the lock: only a file this old is certainly abandoned. */
const FETCHED_FILE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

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

/** True while nobody has touched the schedule or the retention (the column defaults in db/schema). */
function isDefaultSettings(s: typeof backupSettings.$inferSelect | undefined): boolean {
  return (
    !s || (!s.enabled && s.frequency === 'daily' && s.timeLocal === '03:30' && s.weekday === null && s.keepLast === 7)
  );
}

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
  /** Development only: run rclone inside this container. */
  rcloneDockerContainer?: string | undefined;
  /** Injected in tests. */
  smb?: SmbClient;
  /** Injected in tests. */
  cloud?: CloudClient;
  /** Waits between remote retries (tests use 0). */
  retryDelayMs?: number;
  now?: () => Date;
  /** CLI only: wait this long after switching maintenance on, so the server process has seen the flag. */
  maintenanceSettleMs?: number;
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
  /** Copies on the remote destinations, NAS and cloud (empty when none is configured). */
  copies: Array<{ destinationId: string; status: 'success' | 'failed'; errorCode: BackupErrorCode | null }>;
}

type RestoreSource = { runId: string } | { file: string };

/** `recoveredOff`: NAS, cloud or schedule came from the backup and are switched off (only set when true). */
export type RestoreOutcome = RestoreStatus & { recoveredOff?: true };

/** A destination form, already validated by backupDestinationRequest. */
export type DestinationInput = z.output<typeof backupDestinationRequest>;
/** The "test connection" form (backupDestinationTestRequest). */
export type DestinationTestInput = z.output<typeof backupDestinationTestRequest>;
type SmbInput = Extract<DestinationTestInput, { kind: 'smb' }>;
type CloudInput = Extract<DestinationTestInput, { kind: 'cloud' }>;
type DestinationRow = typeof backupDestinations.$inferSelect;

/** What copies, retention and restores need from a remote destination, whatever its kind. */
interface Remote {
  upload(file: string, name: string, sha256: string, state: UploadState): Promise<void>;
  download(name: string, file: string): Promise<void>;
  remove(name: string): Promise<void>;
}

const REMOTE_KINDS: Array<DestinationRow['kind']> = ['smb', 'cloud'];

/** A form value the service refuses: shown next to `field` as the translated `key`. */
export class DestinationInputError extends Error {
  constructor(
    readonly field: 'password' | 'name' | 'config' | 'path',
    readonly key: string,
  ) {
    super(key);
    this.name = 'DestinationInputError';
  }
}

/** The shared parser also refuses keys that would make rclone read files or credentials of this server. */
function cloudSection(raw: string) {
  const parsed = parseRcloneSection(raw);
  if (!parsed.ok) throw new DestinationInputError('config', parsed.error);
  return parsed;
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

/** Name for the local destination row: names are unique across kinds. */
function freeLocalName(taken: string[]): string {
  let name = LOCAL_DESTINATION;
  for (let i = 2; taken.includes(name); i++) name = `${LOCAL_DESTINATION} ${i}`;
  return name;
}

export class BackupService {
  readonly keys: AgeKeyPair;
  private readonly tools: ToolsConfig;
  private readonly smb: SmbClient;
  private readonly cloud: CloudClient;
  private readonly now: () => Date;
  private maintenance: { since: Date; reason: string } | null = null;
  private readonly restores = new Map<string, RestoreStatus>();
  private running = 0;

  constructor(private readonly deps: BackupServiceDeps) {
    this.keys = deriveAgeKeyPair(deps.secretKey);
    this.tools = { databaseUrl: deps.databaseUrl, dockerContainer: deps.dockerContainer };
    this.now = deps.now ?? (() => new Date());
    this.smb = deps.smb ?? createSmbClient({ dockerContainer: deps.smbDockerContainer });
    this.cloud =
      deps.cloud ??
      createCloudClient({
        // Next to the uploads, in the folder the service may write (/var/lib/spuntino), and not backed up.
        cacheDir: path.join(path.dirname(deps.uploadsDir), 'rclone-cache'),
        dockerContainer: deps.rcloneDockerContainer,
      });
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

  /**
   * Makes sure the local destination row exists and points at BACKUP_DIR. Found by kind: a NAS or cloud may
   * be called like it (saved by an older release, or before this row existed).
   */
  async localDestinationId(): Promise<string> {
    const find = async () => {
      const [row] = await this.deps.db
        .select({ id: backupDestinations.id, localPath: backupDestinations.localPath })
        .from(backupDestinations)
        .where(eq(backupDestinations.kind, 'local'))
        .orderBy(backupDestinations.createdAt, backupDestinations.id)
        .limit(1);
      return row;
    };
    const row = await find();
    if (row) {
      if (row.localPath !== this.deps.backupDir) {
        await this.deps.db
          .update(backupDestinations)
          .set({ localPath: this.deps.backupDir })
          .where(eq(backupDestinations.id, row.id));
      }
      return row.id;
    }
    const names = await this.deps.db.select({ name: backupDestinations.name }).from(backupDestinations);
    const [created] = await this.deps.db
      .insert(backupDestinations)
      .values({ kind: 'local', name: freeLocalName(names.map((n) => n.name)), localPath: this.deps.backupDir })
      .onConflictDoNothing()
      .returning({ id: backupDestinations.id });
    // Nothing inserted: another process made it in the meantime.
    const id = created?.id ?? (await find())?.id;
    if (!id) throw new BackupError('database', 'destinazione locale non creata');
    // Runs recorded on a remote of that name by an older release are local files: retention must see them.
    const remotes = this.deps.db
      .select({ id: backupDestinations.id })
      .from(backupDestinations)
      .where(inArray(backupDestinations.kind, REMOTE_KINDS));
    await this.deps.db
      .update(backupRuns)
      .set({ destinationId: id })
      .where(or(isNull(backupRuns.destinationId), inArray(backupRuns.destinationId, remotes)));
    return id;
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
    const destinations = await this.remoteDestinations();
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
   * fetched from an active NAS or cloud into `fetchDir` (the caller removes it with `cleanup`). Checked against the
   * run's SHA-256 either way. A damaged local file is left where it is, and the copies are tried instead.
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
    let damaged = false;
    if (info) {
      // Unreadable counts as damaged.
      const intact = !run.sha256 || run.sha256 === (await sha256File(local).catch(() => null));
      if (intact) return { file: local, fileName, sizeBytes: info.size, cleanup: nothing };
      damaged = true;
      this.deps.logger.warn({ runId, fileName }, 'file locale del backup danneggiato: si prova con le copie remote');
    }
    // Not here any more, or damaged: a verified copy on an active NAS or cloud.
    const copies = await this.deps.db
      .select({ destination: backupDestinations })
      .from(backupCopies)
      .innerJoin(backupDestinations, eq(backupCopies.destinationId, backupDestinations.id))
      .where(
        and(
          eq(backupCopies.runId, runId),
          eq(backupCopies.status, 'success'),
          eq(backupDestinations.enabled, true),
          inArray(backupDestinations.kind, REMOTE_KINDS),
        ),
      )
      // Enum order: a NAS copy is tried before a cloud one (closer and faster).
      .orderBy(backupDestinations.kind);
    if (copies.length === 0) {
      throw damaged ? new BackupError('checksum') : new BackupError('not_found', 'file non più presente');
    }
    const dir = fetchDir ?? this.deps.backupDir;
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `.fetch-${randomUUID()}${ARCHIVE_EXT}`);
    const cleanup = () => rm(file, { force: true });
    let lastError: unknown = new BackupError('not_found');
    for (const { destination } of copies) {
      try {
        const remote = this.remote(destination);
        await withRetry(() => remote.download(fileName, file), { baseDelayMs: this.deps.retryDelayMs ?? 2000 });
        if (run.sha256 && run.sha256 !== (await sha256File(file)))
          throw new BackupError('checksum', 'copia remota alterata');
        return { file, fileName, sizeBytes: (await stat(file)).size, cleanup };
      } catch (err) {
        lastError = err;
        this.deps.logger.warn(
          { runId, destination: destination.name, err: classifyError(err).code },
          'copia remota non scaricata',
        );
        await cleanup();
      }
    }
    throw damaged ? new BackupError('checksum') : classifyError(lastError);
  }

  /** Whether a run can be downloaded or restored, without fetching anything from the remote copies. */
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

  // ─── Remote destinations (SMB/NAS and cloud) ───────────────────────────────
  private async remoteDestinations() {
    return this.deps.db
      .select()
      .from(backupDestinations)
      .where(inArray(backupDestinations.kind, REMOTE_KINDS))
      .orderBy(backupDestinations.name);
  }

  private destinationDto(d: DestinationRow): BackupDestinationDto {
    const base = {
      id: d.id,
      name: d.name,
      enabled: d.enabled,
      lastTestAt: d.lastTestAt?.toISOString() ?? null,
      lastTestOk: d.lastTestOk,
      lastTestError: (d.lastTestError as BackupErrorCode | null) ?? null,
    };
    if (d.kind === 'cloud') {
      return {
        ...base,
        kind: 'cloud',
        backend: d.cloudBackend as CloudBackend,
        provider: d.cloudProvider,
        path: d.cloudPath ?? '',
        configSet: d.cloudConfigEnc !== null,
      };
    }
    return {
      ...base,
      kind: 'smb',
      host: d.smbHost ?? '',
      share: d.smbShare ?? '',
      path: d.smbPath ?? '',
      domain: d.smbDomain ?? '',
      username: d.smbUsername ?? '',
      passwordSet: d.smbPasswordEnc !== null,
    };
  }

  /** Connection values of a saved NAS, with the password decrypted (in memory only). */
  private smbTarget(d: DestinationRow): SmbTarget {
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

  /**
   * A saved cloud destination, with the configuration decrypted (in memory only). A refreshed token is saved
   * only if the stored configuration is still the one it came from: a long upload must not undo an edit.
   */
  private cloudTarget(d: DestinationRow): CloudTarget {
    if (d.kind !== 'cloud' || !d.cloudConfigEnc || !d.cloudPath)
      throw new BackupError('not_found', 'destinazione non cloud');
    return {
      config: decrypt(this.deps.secretKey, d.cloudConfigEnc),
      backend: d.cloudBackend as CloudBackend,
      path: d.cloudPath,
      onConfigChange: async (config) => {
        const next = encrypt(this.deps.secretKey, config);
        const rows = await this.deps.db
          .update(backupDestinations)
          .set({ cloudConfigEnc: next })
          .where(and(eq(backupDestinations.id, d.id), eq(backupDestinations.cloudConfigEnc, d.cloudConfigEnc!)))
          .returning({ id: backupDestinations.id })
          .catch((err: unknown) => {
            // The service may have replaced the old token: without this line a later cloud_auth has no trace.
            this.deps.logger.warn({ destination: d.name }, 'token rinnovato del cloud non salvato');
            throw err;
          });
        if (rows.length > 0) d.cloudConfigEnc = next;
      },
    };
  }

  private remote(d: DestinationRow): Remote {
    if (d.kind === 'cloud') {
      const target = this.cloudTarget(d);
      return {
        upload: (file, name, _sha256, state) => this.cloud.upload(target, file, name, state),
        download: (name, file) => this.cloud.download(target, name, file),
        remove: (name) => this.cloud.remove(target, name),
      };
    }
    const target = this.smbTarget(d);
    return {
      upload: (file, name, sha256, state) => this.smb.upload(target, file, name, sha256, state),
      download: (name, file) => this.smb.download(target, name, createWriteStream(file)),
      remove: (name) => this.smb.remove(target, name),
    };
  }

  async destination(id: string) {
    const [row] = await this.deps.db
      .select()
      .from(backupDestinations)
      .where(and(eq(backupDestinations.id, id), inArray(backupDestinations.kind, REMOTE_KINDS)));
    return row ?? null;
  }

  /**
   * Password to use for a form: the typed one, or the stored one when the connection still points at the same
   * place. Changing host, share, user or domain needs the password again, so a stored password is never sent
   * to a new server (DestinationInputError on field "password").
   */
  private resolvePassword(row: DestinationRow | null, input: Omit<SmbInput, 'destinationId'>): string {
    if (input.password) return input.password;
    if (!row?.smbPasswordEnc) throw new DestinationInputError('password', 'admin.errors.smb_password');
    const same =
      row.smbHost === input.host &&
      row.smbShare === input.share &&
      (row.smbUsername ?? '') === input.username &&
      (row.smbDomain ?? '') === input.domain;
    if (!same) throw new DestinationInputError('password', 'admin.errors.smb_password_again');
    return decrypt(this.deps.secretKey, row.smbPasswordEnc);
  }

  /** Columns to store for a form. `row` = the destination being edited (its secret is kept when not typed). */
  private columns(input: DestinationInput, row: DestinationRow | null) {
    const common = { name: input.name, enabled: input.enabled };
    if (input.kind === 'smb') {
      const password = this.resolvePassword(row, input);
      return {
        ...common,
        smbHost: input.host,
        smbShare: input.share,
        smbPath: input.path,
        smbDomain: input.domain || null,
        smbUsername: input.username,
        smbPasswordEnc: encrypt(this.deps.secretKey, password),
      };
    }
    if (!input.config) {
      if (!row?.cloudConfigEnc) throw new DestinationInputError('config', 'admin.errors.cloud_config');
      return { ...common, cloudPath: input.path };
    }
    const section = cloudSection(input.config);
    return {
      ...common,
      cloudPath: input.path,
      cloudConfigEnc: encrypt(this.deps.secretKey, section.text),
      cloudBackend: section.backend,
      cloudProvider: section.provider,
    };
  }

  async createDestination(input: DestinationInput): Promise<BackupDestinationDto> {
    // Kept for the server's own folder, whose row may not exist yet.
    if (input.name === LOCAL_DESTINATION) throw new DestinationInputError('name', 'admin.errors.smb_name_taken');
    const [row] = await this.deps.db
      .insert(backupDestinations)
      .values({ kind: input.kind, ...this.columns(input, null) })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new DestinationInputError('name', 'admin.errors.smb_name_taken');
    return this.destinationDto(row);
  }

  /** Null when there is no destination of that id and kind: the kind of a destination never changes. */
  async updateDestination(
    id: string,
    input: DestinationInput,
  ): Promise<{ dto: BackupDestinationDto; changed: string[] } | null> {
    const before = await this.destination(id);
    if (!before || before.kind !== input.kind) return null;
    const values = { ...this.columns(input, before), updatedAt: this.now() };
    const conflict = await this.deps.db
      .select({ id: backupDestinations.id })
      .from(backupDestinations)
      .where(eq(backupDestinations.name, values.name));
    // A destination already called like the local one can still be edited.
    const reserved = values.name === LOCAL_DESTINATION && before.name !== LOCAL_DESTINATION;
    if (reserved || conflict.some((c) => c.id !== id))
      throw new DestinationInputError('name', 'admin.errors.smb_name_taken');
    const [row] = await this.deps.db
      .update(backupDestinations)
      .set(values)
      .where(eq(backupDestinations.id, id))
      .returning();
    const fields =
      input.kind === 'smb'
        ? (['name', 'enabled', 'smbHost', 'smbShare', 'smbPath', 'smbDomain', 'smbUsername'] as const)
        : (['name', 'enabled', 'cloudPath'] as const);
    const changed: string[] = fields.filter((k) => before[k] !== row![k]);
    if (input.kind === 'smb' && input.password) changed.push('password');
    if (input.kind === 'cloud' && input.config) changed.push('config');
    return { dto: this.destinationDto(row!), changed };
  }

  /** Removes the destination and its copy records. Files already on the NAS or the cloud stay there. */
  async deleteDestination(id: string): Promise<boolean> {
    const rows = await this.deps.db
      .delete(backupDestinations)
      .where(and(eq(backupDestinations.id, id), inArray(backupDestinations.kind, REMOTE_KINDS)))
      .returning({ id: backupDestinations.id });
    return rows.length > 0;
  }

  /** "Testa connessione": log in, write, check, delete. Records the result on a saved destination. */
  async testDestination(id: string | null | undefined, input: SmbInput | CloudInput): Promise<BackupErrorCode | null> {
    const row = id ? await this.destination(id) : null;
    if (id && row?.kind !== input.kind) throw new BackupError('not_found');
    // Form problems are thrown here (400), connection problems are the result.
    let run: () => Promise<void>;
    if (input.kind === 'smb') {
      const password = this.resolvePassword(row, input);
      const { host, share, path: folder, domain, username } = input;
      run = () => this.smb.test({ host, share, path: folder, domain, username, password });
    } else {
      let target: CloudTarget;
      if (input.config) {
        // A pasted configuration is only tried: a token refreshed during the test is not saved.
        const section = cloudSection(input.config);
        target = { config: section.text, backend: section.backend, path: input.path };
      } else {
        if (!row?.cloudConfigEnc) throw new DestinationInputError('config', 'admin.errors.cloud_config');
        target = { ...this.cloudTarget(row), path: input.path };
      }
      run = () => this.cloud.test(target);
    }
    let error: BackupErrorCode | null = null;
    try {
      await run();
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

  /** Copies a finished backup to every active NAS and cloud, with up to 3 attempts for network errors. */
  private async copyToDestinations(
    runId: string,
    file: string,
    fileName: string,
    sha256: string,
  ): Promise<BackupOutcome['copies']> {
    const destinations = (await this.remoteDestinations()).filter((d) => d.enabled);
    const results: BackupOutcome['copies'] = [];
    for (const dest of destinations) {
      let copyId: string | null = null;
      let attempts = 0;
      try {
        // Inside the try: the destination may have been deleted in the meantime.
        const [copy] = await this.deps.db
          .insert(backupCopies)
          .values({ runId, destinationId: dest.id, startedAt: this.now() })
          .returning({ id: backupCopies.id });
        copyId = copy!.id;
        const remote = this.remote(dest);
        // One per copy, shared by its attempts.
        const state: UploadState = {};
        await withRetry(
          async () => {
            attempts++;
            await remote.upload(file, fileName, sha256, state);
          },
          { baseDelayMs: this.deps.retryDelayMs ?? 2000 },
        );
        await this.deps.db
          .update(backupCopies)
          .set({ status: 'success', verifiedAt: this.now(), attempts })
          .where(eq(backupCopies.id, copyId));
        results.push({ destinationId: dest.id, status: 'success', errorCode: null });
      } catch (err) {
        const e = classifyError(err);
        this.deps.logger.error(
          { runId, destination: dest.name, code: e.code, detail: e.detail, attempts },
          'copia remota non riuscita',
        );
        if (copyId !== null) {
          await this.deps.db
            .update(backupCopies)
            .set({ status: 'failed', attempts, errorCode: e.code })
            .where(eq(backupCopies.id, copyId))
            .catch((dbErr: unknown) => this.deps.logger.error({ err: dbErr }, 'esito della copia non registrato'));
        }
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

  /** Steps 1-3 of a backup: database dump, manifest, encrypted archive in `partFile`. */
  private async writeArchive(staging: string, partFile: string, trigger: BackupTrigger, startedAt: Date) {
    const { uploadsDir } = this.deps;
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
  }

  /**
   * Runs inside the lock. Never throws: the outcome is written to backup_runs and the audit log.
   * `retention: false` for the safety copy of a restore: pruning then could delete the backup being restored.
   */
  private async performBackup(
    runId: string,
    trigger: BackupTrigger,
    actorId: string | null,
    { retention = true }: { retention?: boolean } = {},
  ): Promise<BackupOutcome> {
    const { backupDir, uploadsDir } = this.deps;
    const startedAt = this.now();
    const staging = path.join(backupDir, `.staging-${runId}`);
    let fileName: string;
    let finalFile: string | undefined;
    let partFile: string | undefined;
    let sizeBytes: number;
    let sha256: string;
    try {
      // Inside the try: a failure here must end the run too, not leave it "running".
      fileName = await this.freeFileName(startedAt, trigger);
      finalFile = path.join(backupDir, fileName);
      partFile = `${finalFile}.part`;
      await mkdir(staging, { recursive: true });
      await mkdir(uploadsDir, { recursive: true });
      try {
        await this.writeArchive(staging, partFile, trigger, startedAt);
      } catch (err) {
        if (!(err instanceof FilesChangedError)) throw err;
        // A photo added or removed meanwhile. The dump is redone too: a photo removed after it would be
        // referenced by the database and missing from the archive.
        this.deps.logger.warn({ runId, detail: err.detail }, 'foto cambiate durante il backup: si riprova');
        await rm(partFile, { force: true });
        await this.writeArchive(staging, partFile, trigger, startedAt);
      }
      await rename(partFile, finalFile);

      // 4. Read it back: decrypt with our key and list the contents.
      await verifyArchive(finalFile, this.keys.identity);

      sizeBytes = (await stat(finalFile)).size;
      sha256 = await sha256File(finalFile);
      await this.deps.db
        .update(backupRuns)
        .set({ status: 'success', finishedAt: this.now(), fileName, sizeBytes, sha256 })
        .where(eq(backupRuns.id, runId));
    } catch (err) {
      const e = classifyError(err);
      this.deps.logger.error({ runId, trigger, code: e.code, detail: e.detail }, 'backup non riuscito');
      if (partFile) await rm(partFile, { force: true }).catch(() => {});
      if (finalFile) await rm(finalFile, { force: true }).catch(() => {});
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

    // The backup is good from here on: nothing below may delete it or report it as failed.
    const { logger } = this.deps;
    // 5. Copies on the NAS (3-2-1). The safety copy of a restore stays local: a NAS that is down must
    //    not block or slow down a restore. A failed copy does not fail the backup: it is reported apart.
    let copies: BackupOutcome['copies'] = [];
    let copiesError = false;
    if (trigger !== 'pre_restore') {
      try {
        copies = await this.copyToDestinations(runId, finalFile, fileName, sha256);
      } catch (err) {
        copiesError = true;
        logger.error({ runId, err }, 'copie remote non riuscite');
      }
    }
    if (retention) {
      await this.applyRetention().catch((err: unknown) =>
        logger.error({ runId, err }, 'pulizia dei backup non riuscita'),
      );
    }
    const failedCopies = copies.filter((c) => c.status === 'failed').length;
    await audit(this.deps.db, {
      actorId,
      action: 'backup.created',
      targetType: 'backup',
      targetId: runId,
      result: failedCopies > 0 || copiesError ? 'error' : 'ok',
      metadata: { trigger, fileName, sizeBytes, copies: copies.length, failedCopies },
      at: this.now(),
    }).catch((err: unknown) => logger.error({ runId, err }, 'backup non annotato nel registro'));
    logger.info({ runId, trigger, fileName, sizeBytes, copies: copies.length, failedCopies }, 'backup completato');
    return { runId, status: 'success', errorCode: null, fileName, copies };
  }

  /**
   * Keeps the newest `keepLast` successful backups on each destination: locally, and on every active NAS or cloud
   * among its verified copies. Safety copies of a restore (local only) have a limit of their own. A run leaves the history once no copy of it is left anywhere. Failed runs
   * leave the history after 90 days. A destination that cannot be reached keeps its old copies until the next time.
   */
  async applyRetention(): Promise<number> {
    const { keepLast } = await this.loadSettings();
    const destinationId = await this.localDestinationId();
    const beyond = (kind: SQL, keep: number) =>
      this.deps.db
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
      if (run.fileName) await rm(this.filePath(run.fileName), { force: true });
    }

    for (const dest of (await this.remoteDestinations()).filter((d) => d.enabled)) {
      const extra = await this.deps.db
        .select({ copyId: backupCopies.id, fileName: backupRuns.fileName })
        .from(backupCopies)
        .innerJoin(backupRuns, eq(backupCopies.runId, backupRuns.id))
        .where(and(eq(backupCopies.destinationId, dest.id), eq(backupCopies.status, 'success')))
        .orderBy(desc(backupRuns.startedAt))
        .offset(keepLast);
      for (const copy of extra) {
        try {
          if (copy.fileName) await this.remote(dest).remove(copy.fileName);
          await this.deps.db.delete(backupCopies).where(eq(backupCopies.id, copy.copyId));
        } catch (err) {
          this.deps.logger.warn(
            { destination: dest.name, code: classifyError(err).code },
            'copia remota vecchia non rimossa',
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
   * the API would answer 503 forever. Temporary files (some hold the database in clear) are removed, and a photo
   * folder swap cut in half is completed. Runs at server start and at every scheduler check. Returns the runs fixed.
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
        await this.cleanLeftovers().catch((err: unknown) =>
          this.deps.logger.error({ err }, 'file temporanei dei backup non rimossi'),
        );
        return rows.length;
      });
    } catch (err) {
      if (err instanceof BackupError && err.code === 'busy') return 0;
      throw err;
    }
  }

  /** Files of a backup or restore that crashed. Only under the lock: nobody else can be using them. */
  private async cleanLeftovers(): Promise<void> {
    const { backupDir, uploadsDir, logger } = this.deps;
    const drop = (target: string) => rm(target, { recursive: true, force: true });
    const list = (dir: string) => readdir(dir, { withFileTypes: true }).catch(() => []);
    let removed = 0;
    for (const { name } of await list(backupDir)) {
      const file = path.join(backupDir, name);
      let stale =
        name.startsWith('.staging-') || (name.startsWith('spuntino-') && name.endsWith(`${ARCHIVE_EXT}.part`));
      if (name.startsWith('.fetch-')) {
        const info = await stat(file).catch(() => null);
        stale = info !== null && this.now().getTime() - info.mtimeMs > FETCHED_FILE_MAX_AGE_MS;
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
   * Steps: maintenance (API 503) → pre_restore backup → decrypt, check entries, manifest and checksums →
   * clean + restore in ONE transaction (a failure changes nothing) → migrations if the backup is older →
   * backup history (and, on an unconfigured server, NAS, cloud and schedule recovered switched off) and newer
   * audit entries kept → uploads folder swapped → all sessions and email links revoked → audit → maintenance off.
   */
  restore(
    source: RestoreSource,
    opts: { actorId: string | null; ipPrefix?: string | null } = { actorId: null },
  ): Promise<{ restoreId: string; done: Promise<RestoreOutcome> }> {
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

  private setRestoreStatus(id: string, status: RestoreOutcome): void {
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
  ): Promise<RestoreOutcome> {
    const { db, uploadsDir, logger } = this.deps;
    const staging = path.join(path.dirname(uploadsDir), `${RESTORE_STAGING}${restoreId}`);
    let file: string;
    let label: string;
    let committed = false;
    /** A stricter retention than this server's may be in the database now. */
    let stricterRetention = false;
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

      // Maintenance first: whatever is written after the safety copy would be lost.
      await this.setMaintenance(true);
      if (this.deps.maintenanceSettleMs) await sleep(this.deps.maintenanceSettleMs);

      // Then a safety copy of the current state: if it fails, nothing else happens.
      const preRunId = await this.insertRun('pre_restore', opts.actorId);
      const pre = await this.performBackup(preRunId, 'pre_restore', opts.actorId, { retention: false });
      if (pre.status !== 'success')
        throw new BackupError(pre.errorCode ?? 'unknown', 'backup di sicurezza non riuscito');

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
      // A server with no configuration of its own (a new one) takes the backup's, switched off.
      const recoverDestinations = keep.destinations.every((d) => d.kind === 'local');
      const recoverSettings = recoverDestinations && isDefaultSettings(keep.settings[0]);

      // SQL script from the dump, then BEGIN + clean + script + revoke links + COMMIT through psql.
      // If the input is cut short (crash, kill) psql never sees COMMIT and PostgreSQL rolls everything back.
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
        [{ step: pgStep(this.tools, 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', '-']), failCode: 'database' }],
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
          await (this.deps.migrate ?? runMigrations)(this.deps.databaseUrl);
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
            const [restored] = await tx.update(backupSettings).set({ updatedAt: this.now() }).returning();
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
        if (recoveredKeep !== undefined && recoveredKeep >= (keep.settings[0]?.keepLast ?? 7))
          stricterRetention = false;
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
      const restoredUploads = path.join(staging, manifest.uploadsEntry);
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
      await bestEffort('dati Overture', () => this.deps.overture?.resetAfterRestore() ?? resetRegions(db));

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
          at: this.now(),
        }),
      );
      logger.info({ restoreId, fileName: label, migrated }, 'ripristino completato');
      const status: RestoreOutcome = {
        status: 'success',
        errorCode: null,
        committed: true,
        ...(recoveredOff && { recoveredOff }),
      };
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
      // Pruning skipped for the safety copy happens now, when the archive is no longer needed. Not right after
      // taking another server's stricter retention: it would delete local backups this server was keeping.
      if (!stricterRetention)
        await this.applyRetention().catch((err: unknown) => logger.error({ err }, 'pulizia dei backup non riuscita'));
    }
  }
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
