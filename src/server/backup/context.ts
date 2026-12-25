import path from 'node:path';
import type { Logger } from 'pino';
import type { BackupErrorCode, RestoreStatus, RestoreTestDto } from '@shared/backup';
import type { Database } from '../db/client';
import type { AdminEmailKind } from '../email/templates';
import type { OvertureService } from '../overture/service';
import { deriveAgeKeyPair, type AgeKeyPair } from './age-key';
import { LOCK_SQL } from './lock';
import { createCloudClient, type CloudClient } from './rclone';
import { createSmbClient, type SmbClient } from './smb';
import { BackupError, classifyError, type ToolsConfig } from './tools';

export const HOUR = 60 * 60 * 1000;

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
  /** Tells the admins about a backup nobody was looking at. The server sends in the background, the CLI waits. */
  notify?: (kind: AdminEmailKind) => Promise<void>;
  /** Injected in tests. */
  freeBytes?: () => Promise<number | null>;
}

export interface BackupOutcome {
  runId: string;
  status: 'success' | 'failed';
  errorCode: BackupErrorCode | null;
  fileName: string | null;
  /** Copies on the remote destinations, NAS and cloud (empty when none is configured). */
  copies: Array<{ destinationId: string; status: 'success' | 'failed'; errorCode: BackupErrorCode | null }>;
}

/**
 * `done` settles only once the lock's transaction has committed: the outcome is known a moment earlier, and a
 * backup started right then (the next one in a script, the CLI after a restore) would otherwise find it busy.
 */
export function afterUnlock<T>(outcome: Promise<T>, lock: Promise<unknown>): Promise<T> {
  return outcome.then(async (value) => {
    await lock.catch(() => undefined);
    return value;
  });
}

/** What the parts of the backup service share: dependencies, tool clients, the lock and the in-memory state. */
export class BackupContext {
  readonly keys: AgeKeyPair;
  readonly tools: ToolsConfig;
  readonly smb: SmbClient;
  readonly cloud: CloudClient;
  readonly now: () => Date;
  maintenance: { since: Date; reason: string } | null = null;
  readonly restores = new Map<string, RestoreStatus>();
  /** The last restore test of this process. */
  restoreTest: RestoreTestDto | null = null;
  running = 0;

  constructor(readonly deps: BackupServiceDeps) {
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

  /** Never throws: the backup is what matters. */
  async notify(kind: AdminEmailKind): Promise<void> {
    try {
      await this.deps.notify?.(kind);
    } catch {
      // Not the error: the messages of SMTP servers may echo addresses.
      this.deps.logger.error({}, 'avviso per email agli amministratori non inviato');
    }
  }

  // ─── Lock ──────────────────────────────────────────────────────────────────
  /**
   * Holds a transaction-level advisory lock for the whole operation: works across processes (server, CLI,
   * systemd timer) and is released automatically if the process dies. Throws BackupError('busy').
   */
  withLock<T>(fn: () => Promise<T>): Promise<T> {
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
}

/**
 * Work that goes on after the answer. `prepare` runs under the lock and returns the work itself; the promise resolves
 * when that starts, or rejects with a BackupError when the lock is taken or `prepare` fails.
 */
export function startLocked<T>(
  ctx: BackupContext,
  unexpected: string,
  prepare: () => Promise<() => Promise<T>>,
): Promise<{ done: Promise<T> }> {
  return new Promise((resolve, reject) => {
    let started = false;
    const lock = ctx.withLock(async () => {
      const work = await prepare();
      started = true;
      const outcome = work();
      resolve({ done: afterUnlock(outcome, lock) });
      return outcome;
    });
    lock.catch((err: unknown) => {
      if (!started) reject(classifyError(err));
      else ctx.deps.logger.error({ err }, unexpected);
    });
  });
}
