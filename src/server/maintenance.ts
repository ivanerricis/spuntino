import type { Logger } from 'pino';
import { purgeAuditOlderThan } from './audit/audit';
import { purgeExpiredSessions } from './auth/sessions';
import { purgeThrottle } from './auth/throttle';
import type { Database } from './db/client';

/** Audit entries are kept 90 days (docs/analisi.md §22). */
export const AUDIT_RETENTION_DAYS = 90;
export const MAINTENANCE_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** First run shortly after startup, so it never slows down the boot itself. */
export const MAINTENANCE_FIRST_DELAY_MS = 60 * 1000;

export interface MaintenanceResult {
  sessions: number;
  throttle: number;
  audit: number;
}

/** Removes expired sessions, stale throttle rows and old audit entries. Idempotent. */
export async function runMaintenance(db: Database, now: Date = new Date()): Promise<MaintenanceResult> {
  const sessions = await purgeExpiredSessions(db, now);
  const throttle = await purgeThrottle(db, now);
  const audit = await purgeAuditOlderThan(db, AUDIT_RETENTION_DAYS, now);
  return { sessions, throttle, audit };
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
    /** Injected in tests. */
    run?: typeof runMaintenance;
  } = {},
): () => void {
  const {
    firstDelayMs = MAINTENANCE_FIRST_DELAY_MS,
    intervalMs = MAINTENANCE_INTERVAL_MS,
    now = () => new Date(),
    run = runMaintenance,
  } = opts;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const removed = await run(db, now());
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
