import type { Logger } from 'pino';
import type { OvertureService } from './service';

export const OVERTURE_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;
const FIRST_SYNC_DELAY_MS = 2 * 60_000;

/**
 * Looks for a newer Overture release two minutes after start, then once a day, and imports the picked
 * regions that are missing it (the releases are monthly, so most runs find nothing to do).
 * Returns the stop function.
 */
export function startOvertureScheduler(
  service: Pick<OvertureService, 'sync'>,
  logger: Pick<Logger, 'error'>,
  { intervalMs = OVERTURE_SYNC_INTERVAL_MS, firstDelayMs = FIRST_SYNC_DELAY_MS } = {},
): () => void {
  const run = () => {
    service.sync().catch((err: unknown) => logger.error({ err }, 'sincronizzazione dei dati Overture non riuscita'));
  };
  let interval: NodeJS.Timeout | undefined;
  const first = setTimeout(() => {
    run();
    interval = setInterval(run, intervalMs);
    interval.unref();
  }, firstDelayMs);
  first.unref();
  return () => {
    clearTimeout(first);
    if (interval) clearInterval(interval);
  };
}
