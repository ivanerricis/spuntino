import path from 'node:path';
import { and, eq, isNotNull, lt } from 'drizzle-orm';
import type { Logger } from 'pino';
import { sweepOrphanFiles, type SweepLogger } from './media/orphans';
import { TRASH_DAYS } from '@shared/places';
import { audit, purgeAuditOlderThan } from './audit/audit';
import { purgeExpiredSessions } from './auth/sessions';
import { purgeThrottle } from './auth/throttle';
import { purgeEmailTokens } from './email/tokens';
import type { Database } from './db/client';
import { categories, places, users } from './db/schema';
import { purgeLists } from './lists/cleanup';
import { handOverOwnedLists } from './lists/handover';
import { removePlaceFiles, removeUserFiles } from './media/storage';

/** Audit entries are kept 90 days (docs/analisi.md §22). */
export const AUDIT_RETENTION_DAYS = 90;
export const MAINTENANCE_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** First run shortly after startup, so it never slows down the boot itself. */
export const MAINTENANCE_FIRST_DELAY_MS = 60 * 1000;

export interface MaintenanceResult {
  sessions: number;
  throttle: number;
  audit: number;
  places: number;
  users: number;
  emailTokens: number;
  /** Expired list invites and links, and places removed from lists that cannot come back. */
  lists: number;
  /** Files the database no longer knows, moved out of the uploads folder. */
  orphans: number;
}

/** For callers without a logger (the CLI). */
const consoleLogger: SweepLogger = {
  info: (obj: unknown, msg?: string) => console.log(msg, obj),
  warn: (obj: unknown, msg?: string) => console.warn(msg, obj),
};

/** Same default as config.uploadsDir, for callers that do not pass it. */
export function defaultUploadsDir(): string {
  return path.resolve(
    process.env.UPLOADS_DIR ?? (process.env.NODE_ENV === 'production' ? '/var/lib/spuntino/uploads' : 'data/uploads'),
  );
}

/** Permanently deletes places trashed more than 30 days ago, with their photo files. Returns how many. */
export async function purgeTrashedPlaces(
  db: Database,
  uploadsDir: string,
  now: Date = new Date(),
  logger: SweepLogger = consoleLogger,
): Promise<number> {
  const cutoff = new Date(now.getTime() - TRASH_DAYS * 86_400_000);
  const removed = await db.delete(places).where(lt(places.deletedAt, cutoff)).returning({ id: places.id });
  // Files go only after the rows are gone (photo rows cascade).
  await Promise.all(removed.map((p) => removePlaceFiles(logger, uploadsDir, p.id)));
  return removed.length;
}

/**
 * Permanently deletes accounts whose 30-day deletion window has passed, with everything they own:
 * places (and photo files), personal categories, avatar and rating image. Returns how many.
 */
export async function purgeDeletedUsers(
  db: Database,
  uploadsDir: string,
  now: Date = new Date(),
  logger: SweepLogger = consoleLogger,
): Promise<number> {
  const due = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.status, 'pending_deletion'), lt(users.purgeAfter, now)));
  let purged = 0;
  for (const { id } of due) {
    const placeIds = await db.transaction(async (tx) => {
      // Checked again under a lock: an admin may have cancelled the deletion since the list above.
      const [still] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, id), eq(users.status, 'pending_deletion'), lt(users.purgeAfter, now)))
        .for('update');
      if (!still) return null;
      // The database refuses to delete an owner: whatever is still theirs passes on, or goes if nobody else is in.
      await handOverOwnedLists(tx, id, { deleteWhenAlone: true });
      // places → categories (RESTRICT) and child → parent categories are removed explicitly, in order.
      const removed = await tx.delete(places).where(eq(places.userId, id)).returning({ id: places.id });
      await tx.delete(categories).where(and(eq(categories.ownerId, id), isNotNull(categories.parentId)));
      await tx.delete(categories).where(eq(categories.ownerId, id));
      // Sessions, 2FA, preferences, achievements cascade with the user row.
      await tx.delete(users).where(eq(users.id, id));
      return removed.map((p) => p.id);
    });
    if (!placeIds) continue;
    purged++;
    await Promise.all(placeIds.map((p) => removePlaceFiles(logger, uploadsDir, p)));
    await removeUserFiles(logger, uploadsDir, id);
    await audit(db, { actorId: null, action: 'user.purged', targetType: 'user', targetId: id, at: now });
  }
  return purged;
}

/**
 * Removes expired sessions, stale throttle rows, old audit entries and expired trash. Idempotent. Unknown photo
 * files are looked for only in a folder that was named: a guess could be another database's photos.
 */
export async function runMaintenance(
  db: Database,
  now: Date = new Date(),
  uploadsDir?: string,
  logger: SweepLogger = consoleLogger,
): Promise<MaintenanceResult> {
  const folder = uploadsDir ?? defaultUploadsDir();
  const sessions = await purgeExpiredSessions(db, now);
  const throttle = await purgeThrottle(db, now);
  const auditRemoved = await purgeAuditOlderThan(db, AUDIT_RETENTION_DAYS, now);
  const trashed = await purgeTrashedPlaces(db, folder, now, logger);
  const purgedUsers = await purgeDeletedUsers(db, folder, now, logger);
  const emailTokens = await purgeEmailTokens(db, now);
  const lists = await purgeLists(db, now);
  let orphans = 0;
  if (uploadsDir !== undefined) {
    // Tidying up: its failure must not hide what was done above.
    orphans = await sweepOrphanFiles(db, uploadsDir, now, logger).catch((err: unknown) => {
      logger.warn({ err }, 'controllo dei file non collegati non riuscito');
      return 0;
    });
  }
  return { sessions, throttle, audit: auditRemoved, places: trashed, users: purgedUsers, emailTokens, lists, orphans };
}

/**
 * Runs maintenance inside the server process: once a minute after startup, then every 6 hours.
 * A failure is logged and retried at the next tick; timers are unref'd so they never keep the
 * process alive. Returns a stop function for graceful shutdown.
 */
export function startMaintenance(
  db: Database,
  logger: Pick<Logger, 'info' | 'warn' | 'error'>,
  opts: {
    firstDelayMs?: number;
    intervalMs?: number;
    now?: () => Date;
    /** Where photos live; defaults to UPLOADS_DIR / the config default. */
    uploadsDir?: string;
    /** Injected in tests. */
    run?: typeof runMaintenance;
  } = {},
): () => void {
  const {
    firstDelayMs = MAINTENANCE_FIRST_DELAY_MS,
    intervalMs = MAINTENANCE_INTERVAL_MS,
    now = () => new Date(),
    uploadsDir = defaultUploadsDir(),
    run = runMaintenance,
  } = opts;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const removed = await run(db, now(), uploadsDir, logger);
      logger.info({ removed }, 'manutenzione completata');
    } catch (err) {
      logger.error({ err }, 'manutenzione non riuscita');
    } finally {
      running = false;
    }
  };
  let interval: NodeJS.Timeout | undefined;
  const first = setTimeout(() => {
    void tick();
    interval = setInterval(() => void tick(), intervalMs);
    interval.unref();
  }, firstDelayMs);
  first.unref();
  return () => {
    clearTimeout(first);
    if (interval) clearInterval(interval);
  };
}
