import path from 'node:path';
import { lt } from 'drizzle-orm';
import type { Logger } from 'pino';
import { TRASH_DAYS } from '@shared/places';
import { purgeAuditOlderThan } from './audit/audit';
import { purgeExpiredSessions } from './auth/sessions';
import { purgeThrottle } from './auth/throttle';
import type { Database } from './db/client';
import { places } from './db/schema';
import { removePlaceFiles } from './media/storage';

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
}

/** Same default as config.uploadsDir, for callers that do not pass it. */
function defaultUploadsDir(): string {
  return path.resolve(
    process.env.UPLOADS_DIR ?? (process.env.NODE_ENV === 'production' ? '/var/lib/spuntino/uploads' : 'data/uploads'),
  );
}

/** Permanently deletes places trashed more than 30 days ago, with their photo files. Returns how many. */
export async function purgeTrashedPlaces(db: Database, uploadsDir: string, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - TRASH_DAYS * 86_400_000);
  const removed = await db.delete(places).where(lt(places.deletedAt, cutoff)).returning({ id: places.id });
  // Files go only after the rows are gone (photo rows cascade).
  await Promise.all(removed.map((p) => removePlaceFiles(uploadsDir, p.id)));
  return removed.length;
}

/** Removes expired sessions, stale throttle rows, old audit entries and expired trash. Idempotent. */
export async function runMaintenance(
  db: Database,
  now: Date = new Date(),
  uploadsDir: string = defaultUploadsDir(),
): Promise<MaintenanceResult> {
  const sessions = await purgeExpiredSessions(db, now);
  const throttle = await purgeThrottle(db, now);
  const audit = await purgeAuditOlderThan(db, AUDIT_RETENTION_DAYS, now);
  const trashed = await purgeTrashedPlaces(db, uploadsDir, now);
  return { sessions, throttle, audit, places: trashed };
}

/**
 * Runs maintenance inside the server process: once a minute after startup, then every 6 hours.
 * A failure is logged and retried at the next tick; timers are unref'd so they never keep the
 * process alive. Returns a stop function for graceful shutdown.
 */
export function startMaintenance(
  db: Database,
  logger: Pick<Logger, 'info' | 'error'>,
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
      const removed = await run(db, now(), uploadsDir);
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
