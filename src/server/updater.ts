import { access, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { UpdateOverview, UpdateRunStatus, UpdateSettingsDto } from '@shared/updates';
import { audit } from './audit/audit';
import { isDue, nextSlot } from './backup/schedule';
import type { Database } from './db/client';
import { appSettings, backupRuns, updateSettings } from './db/schema';
import type { UpdateChecker } from './updates';
import { APP_VERSION } from './version';

/** How long the X-App-Update answer is reused. */
const ANNOUNCE_CACHE_MS = 3000;
/** A run still "running" after this long never finished (reboot, killed unit): shown as interrupted. */
export const RUN_STALE_MS = 60 * 60 * 1000;
/** The root unit takes a request at once: one still there after this long is not going to be picked up. */
export const REQUEST_STALE_MS = 5 * 60 * 1000;
/** A run that restarted this process ends within minutes (update.sh waits 90 seconds): after this it was cut short. */
const AFTER_RESTART_MS = 10 * 60 * 1000;
/** A request waiting longer than this is probably not going to be taken: no reason to stop everybody for it. */
const REQUEST_LOCK_MS = 60 * 1000;
const LOG_MAX_BYTES = 32 * 1024;

const VERSION = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
/** status.json as deploy/lib.sh writes it: anything else is ignored. */
const statusFile = z.object({
  state: z.enum(['running', 'succeeded', 'up_to_date', 'failed']),
  from: z.string(),
  to: z.string(),
  startedAt: z.string().regex(ISO),
  finishedAt: z.string(),
  exitCode: z.number().int().nullable(),
});

/** Keeps updated_at when the bookkeeping columns change: it marks when an admin saved the schedule. */
const keepUpdatedAt = { updatedAt: sql`${updateSettings.updatedAt}` };

export class UpdateService {
  private readonly bootAt: number;
  constructor(
    private readonly deps: {
      db: Database;
      requestDir: string;
      stateDir: string;
      logger: Pick<Logger, 'warn' | 'error' | 'info'>;
      /** The daily release check; absent when UPDATE_CHECK_REPO is off. */
      updates?: UpdateChecker | undefined;
      now?: () => Date;
      /** Whether a backup or restore is running; injectable for tests (the shared test database has leftovers). */
      busy?: () => Promise<boolean>;
    },
  ) {
    this.bootAt = this.now().getTime();
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private get requestPath(): string {
    return path.join(this.deps.requestDir, 'request');
  }

  /** An expired request, renamed: the .path unit does not watch it. Its mtime is when it was asked for. */
  private get expiredPath(): string {
    return path.join(this.deps.requestDir, 'request.expired');
  }

  /** The root unit is installed: deploy/lib.sh leaves this marker next to the status. */
  async runnerInstalled(): Promise<boolean> {
    return access(path.join(this.deps.stateDir, 'runner')).then(
      () => true,
      () => false,
    );
  }

  /** A request is waiting for the root unit. One that waited too long is set aside here and no longer counts. */
  async pending(): Promise<boolean> {
    const info = await stat(this.requestPath).catch(() => null);
    if (!info) return false;
    if (this.now().getTime() - info.mtimeMs <= REQUEST_STALE_MS) return true;
    // A run is going on: the request is the runner's to remove.
    if ((await this.status())?.state === 'running') return true;
    try {
      await rename(this.requestPath, this.expiredPath);
    } catch (err) {
      // Gone in the meantime (picked up, or set aside by another call).
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
      this.deps.logger.warn({ err }, 'richiesta di aggiornamento scaduta non rimossa');
      return true;
    }
    this.deps.logger.warn({}, 'richiesta di aggiornamento non presa in carico: annullata');
    return false;
  }

  /** When the expired request was made, unless a run has started since (status times have whole seconds). */
  private async notPickedUp(status: UpdateRunStatus | null): Promise<string | null> {
    const info = await stat(this.expiredPath).catch(() => null);
    if (!info || (status && Date.parse(status.startedAt) >= info.mtimeMs - 1000)) return null;
    return info.mtime.toISOString();
  }

  /** Last run as the root unit wrote it, or null when there is none (or the file is not ours). */
  async status(): Promise<UpdateRunStatus | null> {
    let raw: string;
    try {
      raw = await readFile(path.join(this.deps.stateDir, 'status.json'), 'utf8');
    } catch {
      return null;
    }
    let parsed;
    try {
      parsed = statusFile.safeParse(JSON.parse(raw));
    } catch {
      return null;
    }
    if (!parsed.success) return null;
    const s = parsed.data;
    const finishedAt = ISO.test(s.finishedAt) ? s.finishedAt : null;
    const stale = s.state === 'running' && this.now().getTime() - Date.parse(s.startedAt) > RUN_STALE_MS;
    return {
      state: stale ? 'interrupted' : s.state,
      from: VERSION.test(s.from) ? s.from : null,
      to: VERSION.test(s.to) ? s.to : null,
      startedAt: s.startedAt,
      finishedAt,
      exitCode: s.exitCode,
    };
  }

  async log(): Promise<string | null> {
    try {
      const text = await readFile(path.join(this.deps.stateDir, 'last.log'), 'utf8');
      return text.length > LOG_MAX_BYTES ? text.slice(-LOG_MAX_BYTES) : text;
    } catch {
      return null;
    }
  }

  async loadSettings(): Promise<UpdateSettingsDto & typeof updateSettings.$inferSelect> {
    let [row] = await this.deps.db.select().from(updateSettings).where(eq(updateSettings.id, 1));
    if (!row) {
      [row] = await this.deps.db.insert(updateSettings).values({ id: 1 }).onConflictDoNothing().returning();
      if (!row) [row] = await this.deps.db.select().from(updateSettings).where(eq(updateSettings.id, 1));
    }
    return row!;
  }

  async saveSettings(s: UpdateSettingsDto): Promise<void> {
    await this.loadSettings();
    await this.deps.db
      .update(updateSettings)
      .set({ ...s, weekday: s.frequency === 'weekly' ? s.weekday : null, updatedAt: this.now() })
      .where(eq(updateSettings.id, 1));
  }

  /** Looks for a new release now. False when GitHub did not answer; null when the check is off. */
  async checkNow(): Promise<boolean | null> {
    return this.deps.updates ? this.deps.updates.refresh() : null;
  }

  private announcedMemo: { at: number; value: boolean } | null = null;

  /**
   * An update is asked for or running: every client hears it (the X-App-Update header) and nobody can change
   * anything. It runs on every API request, so the two file checks happen at most once every 3 seconds.
   */
  async announced(): Promise<boolean> {
    const at = this.now().getTime();
    if (this.announcedMemo && at - this.announcedMemo.at < ANNOUNCE_CACHE_MS) return this.announcedMemo.value;
    let value = false;
    try {
      value = ((await this.pending()) && (await this.justAsked(at))) || (await this.running(at));
    } catch {
      // Never fail a response for this.
    }
    this.announcedMemo = { at, value };
    return value;
  }

  private async justAsked(at: number): Promise<boolean> {
    const info = await stat(this.requestPath).catch(() => null);
    return info !== null && at - info.mtimeMs <= REQUEST_LOCK_MS;
  }

  /** A run that died after restarting the server (a reboot) must not lock everybody out until RUN_STALE_MS. */
  private async running(at: number): Promise<boolean> {
    const s = await this.status();
    if (s?.state !== 'running') return false;
    return Date.parse(s.startedAt) >= this.bootAt || at - this.bootAt <= AFTER_RESTART_MS;
  }

  async overview(): Promise<UpdateOverview> {
    await this.reconcile();
    const row = await this.loadSettings();
    const settings: UpdateSettingsDto = {
      enabled: row.enabled,
      frequency: row.frequency,
      timeLocal: row.timeLocal,
      weekday: row.weekday,
    };
    // First: it may set the request aside.
    const pending = await this.pending();
    const [runnerInstalled, status, log] = await Promise.all([this.runnerInstalled(), this.status(), this.log()]);
    return {
      currentVersion: APP_VERSION,
      available: this.deps.updates?.available() ?? null,
      checkEnabled: this.deps.updates !== undefined,
      runnerInstalled,
      pending,
      notPickedUp: pending ? null : await this.notPickedUp(status),
      status,
      log,
      settings,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      // Without the release check the schedule never fires: no next run to announce.
      nextRunAt: settings.enabled && this.deps.updates ? nextSlot(settings, this.now()).toISOString() : null,
    };
  }

  /**
   * Leaves the request for the root unit. Its content is never read there: an empty file is enough.
   * Throws UpdateBusyError when the updater is missing or a run is pending or in progress.
   */
  async request(by: string | null): Promise<void> {
    if (!(await this.runnerInstalled())) throw new UpdateBusyError('unavailable');
    if ((await this.pending()) || (await this.status())?.state === 'running') throw new UpdateBusyError('busy');
    const at = this.now();
    await rm(this.expiredPath, { force: true });
    await writeFile(this.requestPath, '', { mode: 0o640 });
    this.announcedMemo = null;
    // The expiry is counted on this clock. The runner may have taken the file already.
    await utimes(this.requestPath, at, at).catch(() => {});
    await this.loadSettings();
    await this.deps.db
      .update(updateSettings)
      .set({ lastRequestedAt: at, lastRequestedBy: by, ...keepUpdatedAt })
      .where(eq(updateSettings.id, 1));
  }

  /** Writes a finished run to the audit log, once (the conditional update decides who reports it). */
  async reconcile(): Promise<void> {
    const s = await this.status();
    if (!s?.finishedAt) return;
    const finished = new Date(s.finishedAt);
    await this.loadSettings();
    const [row] = await this.deps.db
      .update(updateSettings)
      .set({ lastReportedAt: finished, ...keepUpdatedAt })
      .where(
        and(
          eq(updateSettings.id, 1),
          or(isNull(updateSettings.lastReportedAt), lt(updateSettings.lastReportedAt, finished)),
        ),
      )
      .returning({ by: updateSettings.lastRequestedBy });
    if (!row) return;
    await audit(this.deps.db, {
      actorId: row.by,
      action: s.state === 'failed' ? 'update.failed' : 'update.completed',
      targetType: 'update',
      result: s.state === 'failed' ? 'error' : 'ok',
      metadata: { from: s.from, to: s.to, state: s.state, exitCode: s.exitCode },
      at: finished,
    });
  }

  /** A backup or a restore is running: the update (which stops the service) waits for the next minute. */
  private async busy(): Promise<boolean> {
    if (this.deps.busy) return this.deps.busy();
    const [run] = await this.deps.db
      .select({ id: backupRuns.id })
      .from(backupRuns)
      .where(eq(backupRuns.status, 'running'))
      .limit(1);
    if (run) return true;
    const [app] = await this.deps.db.select({ m: appSettings.maintenanceSince }).from(appSettings).limit(1);
    return Boolean(app?.m);
  }

  /** Once a minute: report finished runs, and at the scheduled slot ask for an update when one is out. */
  async tick(): Promise<'requested' | 'nothing_new' | null> {
    await this.reconcile();
    // Sets aside a request nobody took: left there, it would start an update whenever the unit comes back.
    await this.pending();
    const s = await this.loadSettings();
    const now = this.now();
    const due = isDue(s, { now, settingsUpdatedAt: s.updatedAt, lastScheduledStart: s.lastScheduledAt });
    if (!due || !this.deps.updates || !(await this.runnerInstalled()) || (await this.busy())) return null;
    await this.deps.updates.check();
    await this.deps.db
      .update(updateSettings)
      .set({ lastScheduledAt: now, ...keepUpdatedAt })
      .where(eq(updateSettings.id, 1));
    const available = this.deps.updates.available();
    if (!available) return 'nothing_new';
    try {
      await this.request(null);
    } catch (err) {
      if (err instanceof UpdateBusyError) return null;
      throw err;
    }
    this.deps.logger.info({ version: available.version }, 'aggiornamento programmato richiesto');
    await audit(this.deps.db, {
      actorId: null,
      action: 'update.requested',
      targetType: 'update',
      metadata: { trigger: 'scheduled', version: available.version },
      at: now,
    });
    return 'requested';
  }
}

export class UpdateBusyError extends Error {
  constructor(public readonly reason: 'unavailable' | 'busy') {
    super(reason);
    this.name = 'UpdateBusyError';
  }
}

/** Checks once a minute (first check after `firstDelayMs`). Returns a stop function. */
export function startUpdateScheduler(
  service: UpdateService,
  logger: Pick<Logger, 'error'>,
  opts: { intervalMs?: number; firstDelayMs?: number } = {},
): () => void {
  const { intervalMs = 60_000, firstDelayMs = 45_000 } = opts;
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      await service.tick();
    } catch (err) {
      logger.error({ err }, 'pianificazione degli aggiornamenti non riuscita');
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
