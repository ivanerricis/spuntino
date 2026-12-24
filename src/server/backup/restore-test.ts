import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { Writable } from 'node:stream';
import type { RestoreTestDto } from '@shared/backup';
import { audit } from '../audit/audit';
import { startLocked, type BackupContext } from './context';
import { dumpToSql, unpackBackup } from './restore';
import { assertUnpackSpace } from './space';
import { classifyError } from './tools';

interface RestoreTestSteps {
  runFile(runId: string): Promise<{ file: string; sizeBytes: number; cleanup: () => Promise<void> }>;
}

/**
 * Everything a restore does before touching the database: finds the file (or a remote copy), opens it with this
 * server's key, checks its content and reads the whole dump. Nothing changes. The result is kept in memory until the
 * next test or restart, and in the audit log.
 */
export function startRestoreTest(
  ctx: BackupContext,
  steps: RestoreTestSteps,
  runId: string,
  actorId: string | null,
): Promise<{ done: Promise<RestoreTestDto> }> {
  return startLocked(ctx, 'prova di ripristino: errore inatteso', async () => {
    ctx.restoreTest = { runId, status: 'running', errorCode: null, at: ctx.now().toISOString() };
    return async () => {
      // Named like the folder of a backup, so a crash leaves nothing: the dump inside is in clear.
      const staging = path.join(ctx.deps.backupDir, `.staging-test-${randomUUID()}`);
      let cleanup = async () => {};
      let errorCode: RestoreTestDto['errorCode'] = null;
      try {
        const source = await steps.runFile(runId);
        cleanup = source.cleanup;
        await assertUnpackSpace(ctx, source.sizeBytes);
        await mkdir(staging, { recursive: true });
        const { dumpFile } = await unpackBackup(ctx, source.file, staging);
        await dumpToSql(ctx, dumpFile, new Writable({ write: (_chunk, _enc, next) => next() }));
      } catch (err) {
        const e = classifyError(err);
        errorCode = e.code;
        ctx.deps.logger.error({ runId, code: e.code, detail: e.detail }, 'prova di ripristino non riuscita');
      } finally {
        await rm(staging, { recursive: true, force: true }).catch(() => {});
        await cleanup().catch(() => {});
      }
      await audit(ctx.deps.db, {
        actorId,
        action: 'backup.restore_tested',
        targetType: 'backup',
        targetId: runId,
        result: errorCode ? 'error' : 'ok',
        metadata: errorCode ? { error: errorCode } : null,
        at: ctx.now(),
      }).catch((err: unknown) => ctx.deps.logger.error({ runId, err }, 'prova di ripristino non annotata'));
      ctx.restoreTest = {
        runId,
        status: errorCode ? 'failed' : 'success',
        errorCode,
        at: ctx.now().toISOString(),
      };
      return ctx.restoreTest;
    };
  });
}
