import { and, count, desc, eq, gte, lte } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { BackupSettingsDto, BackupTrigger } from '@shared/backup';
import { backupRuns } from '../db/schema';
import type { BackupContext, BackupOutcome } from './context';
import { isDue, previousSlot, retryAttempt, SCHEDULED_ATTEMPTS } from './schedule';
import { BackupError } from './tools';

/** What a scheduler check does through the service. */
interface TickSteps {
  loadSettings(): Promise<BackupSettingsDto & { updatedAt: Date }>;
  backup(opts: { trigger: BackupTrigger }): Promise<{ runId: string; done: Promise<BackupOutcome> }>;
}

/**
 * One scheduler check: starts the scheduled backup when it is due, or tries a failed one again. The admins are told
 * when the last attempt fails, or when a copy does. Returns the run id, if any.
 */
export async function tick(ctx: BackupContext, steps: TickSteps): Promise<string | null> {
  const settings = await steps.loadSettings();
  if (!settings.enabled) return null;
  const [last] = await ctx.deps.db
    .select({ startedAt: backupRuns.startedAt })
    .from(backupRuns)
    .where(eq(backupRuns.trigger, 'scheduled'))
    .orderBy(desc(backupRuns.startedAt))
    .limit(1);
  const now = ctx.now();
  const due = isDue(settings, {
    now,
    settingsUpdatedAt: settings.updatedAt,
    lastScheduledStart: last?.startedAt ?? null,
  });
  let attempt: number | null = 1;
  if (!due) {
    const runs = await ctx.deps.db
      .select({ trigger: backupRuns.trigger, status: backupRuns.status, finishedAt: backupRuns.finishedAt })
      .from(backupRuns)
      .where(gte(backupRuns.startedAt, previousSlot(settings, now)));
    attempt = retryAttempt(runs, now);
  }
  if (attempt === null) return null;
  try {
    const { runId, done } = await steps.backup({ trigger: 'scheduled' });
    const outcome = await done;
    if (outcome.status === 'failed') {
      if (attempt >= SCHEDULED_ATTEMPTS) await ctx.notify('backup_failed');
    } else if (outcome.copies.some((c) => c.status === 'failed')) await ctx.notify('backup_copy_failed');
    return runId;
  } catch (err) {
    if (err instanceof BackupError && err.code === 'busy') return null;
    throw err;
  }
}

/** A crash during the last attempt: nobody else would say that today's backup is missing. */
export async function noticeInterrupted(
  ctx: BackupContext,
  steps: Pick<TickSteps, 'loadSettings'>,
  runs: Array<{ trigger: BackupTrigger; startedAt: Date }>,
): Promise<void> {
  const run = runs.find((r) => r.trigger === 'scheduled');
  if (!run) return;
  const settings = await steps.loadSettings();
  if (!settings.enabled) return;
  const [tries] = await ctx.deps.db
    .select({ n: count() })
    .from(backupRuns)
    .where(
      and(
        eq(backupRuns.trigger, 'scheduled'),
        gte(backupRuns.startedAt, previousSlot(settings, run.startedAt)),
        lte(backupRuns.startedAt, run.startedAt),
      ),
    );
  if (tries!.n >= SCHEDULED_ATTEMPTS) await ctx.notify('backup_failed');
}

/** Checks the scheduler once a minute (first check after `firstDelayMs`). Returns a stop function. */
export function startBackupScheduler(
  service: { markInterrupted(): Promise<number>; resumeCopies(): Promise<unknown>; tick(): Promise<string | null> },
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
      // Also with the schedule off. A problem here must not stop the backups.
      await service
        .resumeCopies()
        .catch((err: unknown) => logger.error({ err }, 'copie dei backup in attesa non riuscite'));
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
