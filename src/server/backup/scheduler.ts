import { desc, eq } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { BackupSettingsDto, BackupTrigger } from '@shared/backup';
import { backupRuns } from '../db/schema';
import type { BackupContext } from './context';
import { isDue } from './schedule';
import { BackupError } from './tools';

/** What a scheduler check does through the service. */
interface TickSteps {
  loadSettings(): Promise<BackupSettingsDto & { updatedAt: Date }>;
  backup(opts: { trigger: BackupTrigger }): Promise<{ runId: string; done: Promise<unknown> }>;
}

/** One scheduler check: starts the scheduled backup when it is due. Returns the run id, if any. */
export async function tick(ctx: BackupContext, steps: TickSteps): Promise<string | null> {
  const settings = await steps.loadSettings();
  if (!settings.enabled) return null;
  const [last] = await ctx.deps.db
    .select({ startedAt: backupRuns.startedAt })
    .from(backupRuns)
    .where(eq(backupRuns.trigger, 'scheduled'))
    .orderBy(desc(backupRuns.startedAt))
    .limit(1);
  const due = isDue(settings, {
    now: ctx.now(),
    settingsUpdatedAt: settings.updatedAt,
    lastScheduledStart: last?.startedAt ?? null,
  });
  if (!due) return null;
  try {
    const { runId, done } = await steps.backup({ trigger: 'scheduled' });
    await done;
    return runId;
  } catch (err) {
    if (err instanceof BackupError && err.code === 'busy') return null;
    throw err;
  }
}

/** Checks the scheduler once a minute (first check after `firstDelayMs`). Returns a stop function. */
export function startBackupScheduler(
  service: { markInterrupted(): Promise<number>; tick(): Promise<string | null> },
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
