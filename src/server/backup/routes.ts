import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { Hono, type Context } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { eq } from 'drizzle-orm';
import {
  backupDestinationRequest,
  backupDestinationTestRequest,
  backupSettingsRequest,
  restoreRequest,
  type BackupDestinationDto,
  type BackupErrorCode,
  type BackupOverview,
  type RestoreStatus,
} from '@shared/backup';
import { audit, type AuditAction } from '../audit/audit';
import { requestInfo, type AuthDeps } from '../auth/context';
import type { Action } from '../authz/can';
import { authorize, requireAuth } from '../authz/middleware';
import type { Database } from '../db/client';
import { appSettings } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException, apiError } from '../http/errors';
import { parseBody } from '../http/validate';
import { DestinationInputError, MAINTENANCE_FLAG_CACHE_MS, type BackupService } from './service';
import { BackupError } from './tools';

type C = Context<AppEnv>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** BackupError → HTTP error. The detail never leaves the server. */
function httpError(err: unknown): never {
  if (err instanceof BackupError) {
    if (err.code === 'busy') throw new ApiException(409, 'backup_busy');
    if (err.code === 'not_found') throw new ApiException(404, 'not_found');
    throw new ApiException(500, 'backup_failed');
  }
  if (err instanceof DestinationInputError)
    throw new ApiException(400, 'validation', { fields: { [err.field]: err.key } });
  throw err;
}

/**
 * Backups (docs/analisi.md §22.12): admin only. Reading needs the admin role; every action (settings, run,
 * download, restore) also a fresh re-authentication, and is written to the audit log.
 */
export function createBackupRoutes({ db, config, now }: AuthDeps, service: BackupService) {
  const r = new Hono<AppEnv>();
  r.use('*', requireAuth);

  const me = (c: C) => c.get('auth')!;
  const check = (c: C, action: Action) => authorize(me(c), action, now());
  const log = (c: C, action: AuditAction, targetId: string | null, metadata: Record<string, unknown>) =>
    audit(db, {
      actorId: me(c).user.id,
      action,
      targetType: 'backup',
      targetId,
      ipPrefix: requestInfo(c, config).prefix,
      metadata,
      at: now(),
    });
  const runId = (c: C) => {
    const id = c.req.param('id') ?? '';
    if (!UUID.test(id)) throw new ApiException(404, 'not_found');
    return id;
  };

  r.get('/', async (c) => {
    check(c, 'backup.read');
    return c.json<BackupOverview>(await service.overview());
  });

  r.put('/settings', async (c) => {
    check(c, 'backup.manage');
    const body = await parseBody(c, backupSettingsRequest);
    const before = await service.loadSettings();
    await service.saveSettings(body);
    const changed = (Object.keys(body) as Array<keyof typeof body>).filter((k) => body[k] !== before[k]);
    await log(c, 'backup.settings_changed', null, { changed });
    return c.json<BackupOverview>(await service.overview());
  });

  r.post('/run', async (c) => {
    check(c, 'backup.manage');
    try {
      const { runId: id } = await service.backup({ trigger: 'manual', startedBy: me(c).user.id });
      return c.json({ runId: id }, 202);
    } catch (err) {
      httpError(err);
    }
  });

  /** Step 1 of a download: proves the re-authentication (the dialog can retry it), then the browser navigates. */
  r.post('/:id/download', async (c) => {
    check(c, 'backup.download');
    const id = runId(c);
    if (!(await service.hasFile(id))) throw new ApiException(404, 'not_found');
    return c.json({ url: `/api/admin/backups/${id}/file` });
  });

  r.get('/:id/file', async (c) => {
    check(c, 'backup.download');
    const id = runId(c);
    // Local file, or a copy fetched from the NAS or the cloud (removed once sent).
    const file = await service.runFile(id).catch(httpError);
    await log(c, 'backup.downloaded', id, { fileName: file.fileName, sizeBytes: file.sizeBytes });
    const stream = createReadStream(file.file);
    stream.on('close', () => void file.cleanup().catch(() => {}));
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(file.sizeBytes),
        'Content-Disposition': `attachment; filename="${file.fileName}"`,
        'Cache-Control': 'no-store',
      },
    });
  });

  r.post('/:id/restore', async (c) => {
    check(c, 'backup.restore');
    const id = runId(c);
    await parseBody(c, restoreRequest);
    if (!(await service.hasFile(id))) throw new ApiException(404, 'not_found');
    try {
      const { restoreId } = await service.restore(
        { runId: id },
        { actorId: me(c).user.id, ipPrefix: requestInfo(c, config).prefix },
      );
      return c.json({ restoreId }, 202);
    } catch (err) {
      httpError(err);
    }
  });

  /** Makes the missing copies again. Followed through the overview, like a backup. */
  r.post('/:id/copies', async (c) => {
    check(c, 'backup.manage');
    await service.retryCopies(runId(c), me(c).user.id).catch(httpError);
    return c.json({}, 202);
  });

  /** Opens the backup as a restore would, without restoring it. The result is in the overview. */
  r.post('/:id/restore-test', async (c) => {
    check(c, 'backup.manage');
    const id = runId(c);
    if (!(await service.hasFile(id))) throw new ApiException(404, 'not_found');
    await service.testRestore(id, me(c).user.id).catch(httpError);
    return c.json({}, 202);
  });

  // ─── SMB/NAS and cloud destinations ──────────────────────────────────────
  /** What the audit log says about where a destination points. Never credentials or the configuration. */
  const describe = (
    d: { kind: 'smb'; host: string; share: string } | { kind: 'cloud'; path: string; backend?: string },
  ) =>
    d.kind === 'smb'
      ? { kind: d.kind, host: d.host, share: d.share }
      : { kind: d.kind, path: d.path, ...(d.backend ? { backend: d.backend } : {}) };
  const destinationId = (c: C) => {
    const id = c.req.param('id') ?? '';
    if (!UUID.test(id)) throw new ApiException(404, 'not_found');
    return id;
  };

  r.post('/destinations', async (c) => {
    check(c, 'backup.manage');
    const body = await parseBody(c, backupDestinationRequest);
    const dto = await service.createDestination(body).catch(httpError);
    await log(c, 'backup.destination_created', dto.id, { name: dto.name, ...describe(dto) });
    return c.json<BackupDestinationDto>(dto, 201);
  });

  r.put('/destinations/:id', async (c) => {
    check(c, 'backup.manage');
    const id = destinationId(c);
    const body = await parseBody(c, backupDestinationRequest);
    const result = await service.updateDestination(id, body).catch(httpError);
    if (!result) throw new ApiException(404, 'not_found');
    await log(c, 'backup.destination_changed', id, {
      name: result.dto.name,
      kind: result.dto.kind,
      changed: result.changed,
    });
    return c.json<BackupDestinationDto>(result.dto);
  });

  r.delete('/destinations/:id', async (c) => {
    check(c, 'backup.manage');
    const id = destinationId(c);
    const before = await service.destination(id);
    if (!before || !(await service.deleteDestination(id))) throw new ApiException(404, 'not_found');
    await log(c, 'backup.destination_deleted', id, { name: before.name, kind: before.kind });
    return c.body(null, 204);
  });

  /** Tests the form values (saved or not) within 10 s. Never says more than the classified reason. */
  r.post('/destinations/test', async (c) => {
    check(c, 'backup.manage');
    const body = await parseBody(c, backupDestinationTestRequest);
    const error = await service.testDestination(body.destinationId, body).catch(httpError);
    await log(c, 'backup.destination_tested', body.destinationId ?? null, {
      ...describe(body),
      ok: error === null,
      ...(error ? { error } : {}),
    });
    return c.json<{ ok: boolean; errorCode: BackupErrorCode | null }>({ ok: error === null, errorCode: error });
  });

  return r;
}

/** Public: the restoring page polls this, because the restore signs everyone out. Ids are random UUIDs. */
export function createMaintenanceRoutes(service: BackupService | undefined) {
  const r = new Hono<AppEnv>();
  r.get('/restore/:id', (c) => {
    const status = service?.restoreStatus(c.req.param('id'));
    if (!status) return c.json(apiError('not_found', 'Risorsa non trovata', c.get('requestId')), 404);
    return c.json<RestoreStatus>(status);
  });
  return r;
}

/**
 * 503 for the whole API while a restore runs: in this process (memory flag) or from the CLI (app_settings,
 * read at most every 2 seconds). The maintenance status routes and /api/version stay reachable.
 */
export function maintenanceGuard(
  service: BackupService | undefined,
  db: Database | undefined,
): MiddlewareHandler<AppEnv> {
  let cached: { at: number; on: boolean } = { at: 0, on: false };
  const dbFlag = async (): Promise<boolean> => {
    if (!db) return false;
    if (Date.now() - cached.at < MAINTENANCE_FLAG_CACHE_MS) return cached.on;
    try {
      const [row] = await db
        .select({ since: appSettings.maintenanceSince })
        .from(appSettings)
        .where(eq(appSettings.id, 1));
      cached = { at: Date.now(), on: Boolean(row?.since) };
    } catch {
      // During the restore transaction the table may be locked or briefly missing: keep the last answer.
      cached = { at: Date.now(), on: cached.on };
    }
    return cached.on;
  };
  return async (c, next) => {
    const p = c.req.path;
    if (p.startsWith('/api/maintenance/') || p === '/api/version') return next();
    if (service?.inMaintenance() || (await dbFlag())) {
      c.header('Retry-After', '30');
      return c.json(
        apiError('maintenance', 'Manutenzione in corso. Riprova tra qualche minuto.', c.get('requestId')),
        503,
      );
    }
    return next();
  };
}
