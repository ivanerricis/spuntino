import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  BACKUP_HISTORY_LIMIT,
  type BackupCopyDto,
  type BackupErrorCode,
  type BackupOverview,
  type BackupRunDto,
  type BackupSettingsDto,
} from '@shared/backup';
import { backupCopies, backupDestinations, backupRuns } from '../db/schema';
import { ARCHIVE_EXT, sha256File } from './archive';
import type { BackupContext } from './context';
import { isWaiting, shownErrorCode } from './copies';
import { destinationDto, openRemote, REMOTE_KINDS, type DestinationRow } from './destinations';
import { filePath, SAFE_FILE } from './files';
import { nextSlot } from './schedule';
import { withRetry } from './smb';
import { backupSpace } from './space';
import { BackupError, classifyError } from './tools';

function toDto(
  ctx: BackupContext,
  r: typeof backupRuns.$inferSelect,
  copies: Array<BackupCopyDto & { usable: boolean }>,
): BackupRunDto {
  const local = r.status === 'success' && r.fileName !== null && existsSync(filePath(ctx, r.fileName));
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

/** What the overview reads through the service. */
interface OverviewSteps {
  loadSettings(): Promise<BackupSettingsDto & { updatedAt: Date }>;
  remoteDestinations(): Promise<DestinationRow[]>;
}

export async function overview(ctx: BackupContext, steps: OverviewSteps): Promise<BackupOverview> {
  const settings = await steps.loadSettings();
  const runs = await ctx.deps.db
    .select()
    .from(backupRuns)
    .orderBy(desc(backupRuns.startedAt))
    .limit(BACKUP_HISTORY_LIMIT);
  // Without the folder there is no free space to read.
  await mkdir(ctx.deps.backupDir, { recursive: true }).catch(() => {});
  const { freeBytes, low } = await backupSpace(ctx);
  const { updatedAt: _ignored, ...dto } = settings;
  const destinations = await steps.remoteDestinations();
  const names = new Map(destinations.map((d) => [d.id, d]));
  const copyRows = runs.length
    ? await ctx.deps.db
        .select()
        .from(backupCopies)
        .where(
          inArray(
            backupCopies.runId,
            runs.map((r) => r.id),
          ),
        )
    : [];
  const copiesOf = (run: (typeof runs)[number]) =>
    copyRows
      .filter((c) => c.runId === run.id && names.has(c.destinationId))
      .map((c) => {
        const dest = names.get(c.destinationId)!;
        const waiting = isWaiting(ctx, c, run, dest);
        return {
          destinationId: c.destinationId,
          destinationName: dest.name,
          status: waiting ? ('waiting' as const) : c.status,
          errorCode: waiting ? null : (shownErrorCode(c.errorCode) as BackupErrorCode | null),
          usable: c.status === 'success' && dest.enabled,
        };
      });
  return {
    settings: dto,
    nextRunAt: settings.enabled ? nextSlot(settings, ctx.now()).toISOString() : null,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    destination: { path: ctx.deps.backupDir, freeBytes, low },
    destinations: destinations.map((d) => destinationDto(d)),
    running: ctx.running > 0 || runs.some((r) => r.status === 'running'),
    runs: runs.map((r) => toDto(ctx, r, copiesOf(r))),
    restoreTest: ctx.restoreTest,
  };
}

/**
 * The archive of a successful run, for downloads and restores: the local file, or else a verified copy
 * fetched from an active NAS or cloud into `fetchDir` (the caller removes it with `cleanup`). Checked against the
 * run's SHA-256 either way. A damaged local file is left where it is, and the copies are tried instead.
 */
export async function runFile(
  ctx: BackupContext,

  runId: string,
  fetchDir?: string,
): Promise<{ file: string; fileName: string; sizeBytes: number; cleanup: () => Promise<void> }> {
  const [run] = await ctx.deps.db.select().from(backupRuns).where(eq(backupRuns.id, runId));
  if (!run || run.status !== 'success' || !run.fileName) throw new BackupError('not_found');
  const fileName = run.fileName;
  const local = filePath(ctx, fileName);
  const info = await stat(local).catch(() => null);
  const nothing = async () => {};
  let damaged = false;
  if (info) {
    // Unreadable counts as damaged.
    const intact = !run.sha256 || run.sha256 === (await sha256File(local).catch(() => null));
    if (intact) return { file: local, fileName, sizeBytes: info.size, cleanup: nothing };
    damaged = true;
    ctx.deps.logger.warn({ runId, fileName }, 'file locale del backup danneggiato: si prova con le copie remote');
  }
  // Not here any more, or damaged: a verified copy on an active NAS or cloud.
  const copies = await ctx.deps.db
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
  const dir = fetchDir ?? ctx.deps.backupDir;
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `.fetch-${randomUUID()}${ARCHIVE_EXT}`);
  const cleanup = () => rm(file, { force: true });
  let lastError: unknown = new BackupError('not_found');
  for (const { destination } of copies) {
    try {
      const remote = openRemote(ctx, destination);
      await withRetry(() => remote.download(fileName, file), { baseDelayMs: ctx.deps.retryDelayMs ?? 2000 });
      if (run.sha256 && run.sha256 !== (await sha256File(file)))
        throw new BackupError('checksum', 'copia remota alterata');
      return { file, fileName, sizeBytes: (await stat(file)).size, cleanup };
    } catch (err) {
      lastError = err;
      ctx.deps.logger.warn(
        { runId, destination: destination.name, err: classifyError(err).code },
        'copia remota non scaricata',
      );
      await cleanup();
    }
  }
  throw damaged ? new BackupError('checksum') : classifyError(lastError);
}

/** Whether a run can be downloaded or restored, without fetching anything from the remote copies. */
export async function hasFile(ctx: BackupContext, runId: string): Promise<boolean> {
  const [run] = await ctx.deps.db.select().from(backupRuns).where(eq(backupRuns.id, runId));
  if (!run || run.status !== 'success' || !run.fileName || !SAFE_FILE.test(run.fileName)) return false;
  if (existsSync(filePath(ctx, run.fileName))) return true;
  const [copy] = await ctx.deps.db
    .select({ id: backupCopies.id })
    .from(backupCopies)
    .innerJoin(backupDestinations, eq(backupCopies.destinationId, backupDestinations.id))
    .where(and(eq(backupCopies.runId, runId), eq(backupCopies.status, 'success'), eq(backupDestinations.enabled, true)))
    .limit(1);
  return Boolean(copy);
}
