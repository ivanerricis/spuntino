import type { BackupOverview, BackupSettingsDto, BackupTrigger, BackupErrorCode, RestoreStatus } from '@shared/backup';
import type { AgeKeyPair } from './age-key';
import * as backupRun from './backup-run';
import { BackupContext, type BackupOutcome, type BackupServiceDeps } from './context';
import * as copies from './copies';
import * as destinations from './destinations';
import type { DestinationInput, DestinationTestInput } from './destinations';
import * as restoring from './restore';
import { startRestoreTest } from './restore-test';
import type { RestoreOutcome } from './restore';
import * as retention from './retention';
import * as runs from './runs';
import * as scheduler from './scheduler';
import * as settings from './settings';

export type { BackupOutcome, BackupServiceDeps } from './context';
export { DestinationInputError, type DestinationInput, type DestinationTestInput } from './destinations';
export { backupFileName } from './files';
export type { RestoreOutcome } from './restore';
export { startBackupScheduler } from './scheduler';

/** How long the API of another process may go on trusting its last read of the maintenance flag. */
export const MAINTENANCE_FLAG_CACHE_MS = 2000;

/**
 * Backups, restores and their destinations. The work is in the modules next to this file; the steps they share go
 * back through the methods here.
 */
export class BackupService {
  readonly keys: AgeKeyPair;
  private readonly ctx: BackupContext;

  constructor(deps: BackupServiceDeps) {
    this.ctx = new BackupContext(deps);
    this.keys = this.ctx.keys;
  }

  /** True while a restore runs in this process: the API answers 503. */
  inMaintenance(): boolean {
    return this.ctx.maintenance !== null;
  }

  restoreStatus(id: string): RestoreStatus | undefined {
    return this.ctx.restores.get(id);
  }

  localDestinationId(): Promise<string> {
    return destinations.localDestinationId(this.ctx);
  }

  loadSettings(): Promise<BackupSettingsDto & { updatedAt: Date }> {
    return settings.loadSettings(this.ctx);
  }

  saveSettings(s: BackupSettingsDto): Promise<void> {
    return settings.saveSettings(this.ctx, s);
  }

  overview(): Promise<BackupOverview> {
    return runs.overview(this.ctx, {
      loadSettings: () => this.loadSettings(),
      remoteDestinations: () => this.remoteDestinations(),
    });
  }

  runFile(runId: string, fetchDir?: string) {
    return runs.runFile(this.ctx, runId, fetchDir);
  }

  hasFile(runId: string): Promise<boolean> {
    return runs.hasFile(this.ctx, runId);
  }

  private remoteDestinations() {
    return destinations.remoteDestinations(this.ctx);
  }

  destination(id: string) {
    return destinations.findDestination(this.ctx, id);
  }

  createDestination(input: DestinationInput) {
    return destinations.createDestination(this.ctx, input);
  }

  updateDestination(id: string, input: DestinationInput) {
    return destinations.updateDestination(this.ctx, id, input);
  }

  deleteDestination(id: string): Promise<boolean> {
    return destinations.deleteDestination(this.ctx, id);
  }

  testDestination(id: string | null | undefined, input: DestinationTestInput): Promise<BackupErrorCode | null> {
    return destinations.testDestination(this.ctx, id, input);
  }

  private async copyToDestinations(runId: string, file: string, fileName: string, sha256: string) {
    return copies.copyToDestinations(this.ctx, await this.activeDestinations(), { runId, file, fileName, sha256 });
  }

  private async activeDestinations() {
    return (await this.remoteDestinations()).filter((d) => d.enabled);
  }

  private get laterCopies(): copies.LaterCopySteps {
    return { runFile: (runId) => this.runFile(runId), applyRetention: () => this.applyRetention() };
  }

  /** Copies left behind by an update or a restart. */
  resumeCopies() {
    return copies.resumeCopies(this.ctx, this.laterCopies);
  }

  retryCopies(runId: string, actorId: string | null) {
    return copies.retryCopies(this.ctx, this.laterCopies, runId, actorId);
  }

  testRestore(runId: string, actorId: string | null) {
    return startRestoreTest(this.ctx, { runFile: (id) => this.runFile(id) }, runId, actorId);
  }

  backup(opts: { trigger: BackupTrigger; startedBy?: string | null }) {
    return backupRun.startBackup(
      this.ctx,
      {
        insertRun: (trigger, startedBy) => this.insertRun(trigger, startedBy),
        performBackup: (runId, trigger, actorId) => this.performBackup(runId, trigger, actorId),
      },
      opts,
    );
  }

  private insertRun(trigger: BackupTrigger, startedBy: string | null) {
    return backupRun.insertRun(this.ctx, () => this.localDestinationId(), trigger, startedBy);
  }

  private freeFileName(at: Date, trigger: BackupTrigger) {
    return backupRun.freeFileName(this.ctx, at, trigger);
  }

  private performBackup(
    runId: string,
    trigger: BackupTrigger,
    actorId: string | null,
    opts?: { retention?: boolean },
  ): Promise<BackupOutcome> {
    const steps: backupRun.PerformBackupSteps = {
      freeFileName: (at, t) => this.freeFileName(at, t),
      copyToDestinations: (id, file, fileName, sha256) => this.copyToDestinations(id, file, fileName, sha256),
      postponeCopies: async (id) => copies.postponeCopies(this.ctx, await this.activeDestinations(), id),
      applyRetention: () => this.applyRetention(),
    };
    return backupRun.performBackup(this.ctx, steps, runId, trigger, actorId, opts);
  }

  applyRetention(): Promise<number> {
    return retention.applyRetention(this.ctx, {
      loadSettings: () => this.loadSettings(),
      localDestinationId: () => this.localDestinationId(),
      remoteDestinations: () => this.remoteDestinations(),
    });
  }

  async markInterrupted(): Promise<number> {
    const interrupted = await retention.markInterrupted(this.ctx);
    await scheduler.noticeInterrupted(this.ctx, { loadSettings: () => this.loadSettings() }, interrupted);
    return interrupted.length;
  }

  tick(): Promise<string | null> {
    return scheduler.tick(this.ctx, {
      loadSettings: () => this.loadSettings(),
      backup: (opts) => this.backup(opts),
    });
  }

  restore(
    source: Parameters<typeof restoring.startRestore>[2],
    opts: { actorId: string | null; ipPrefix?: string | null } = { actorId: null },
  ): Promise<{ restoreId: string; done: Promise<RestoreOutcome> }> {
    const steps: restoring.RestoreSteps = {
      runFile: (runId) => this.runFile(runId),
      insertRun: (trigger, startedBy) => this.insertRun(trigger, startedBy),
      performBackup: (runId, trigger, actorId, o) => this.performBackup(runId, trigger, actorId, o),
      applyRetention: () => this.applyRetention(),
    };
    return restoring.startRestore(this.ctx, steps, source, opts);
  }
}
