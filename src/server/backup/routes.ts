import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { Hono, type Context } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { eq } from 'drizzle-orm';
import { backupSettingsRequest, restoreRequest, type BackupOverview, type RestoreStatus } from '@shared/backup';
import { audit, type AuditAction } from '../audit/audit';
import { requestInfo, type AuthDeps } from '../auth/context';
import { can, type Action } from '../authz/can';
import { assertElevated, requireAuth } from '../authz/middleware';
import type { Database } from '../db/client';
import { appSettings } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException, apiError } from '../http/errors';
import { parseBody } from '../http/validate';
import type { BackupService } from './service';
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
  const check = (c: C, action: Action, elevated: boolean) => {
    const auth = me(c);
    if (!can({ id: auth.user.id, role: auth.user.role }, action)) throw new ApiException(403, 'auth.forbidden');
    if (elevated) assertElevated(auth, now());
  };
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
    check(c, 'backup.manage', false);
    return c.json<BackupOverview>(await service.overview());
  });

  r.put('/settings', async (c) => {
    check(c, 'backup.manage', true);
    const body = await parseBody(c, backupSettingsRequest);
    const before = await service.loadSettings();
    await service.saveSettings(body);
    const changed = (Object.keys(body) as Array<keyof typeof body>).filter((k) => body[k] !== before[k]);
    await log(c, 'backup.settings_changed', null, { changed });
    return c.json<BackupOverview>(await service.overview());
  });

  r.post('/run', async (c) => {
    check(c, 'backup.manage', true);
    try {
      const { runId: id } = await service.backup({ trigger: 'manual', startedBy: me(c).user.id });
      return c.json({ runId: id }, 202);
    } catch (err) {
      httpError(err);
    }
  });

  /** Step 1 of a download: proves the re-authentication (the dialog can retry it), then the browser navigates. */
  r.post('/:id/download', async (c) => {
    check(c, 'backup.download', true);
    const id = runId(c);
    await service.runFile(id).catch(httpError);
    return c.json({ url: `/api/admin/backups/${id}/file` });
  });

  r.get('/:id/file', async (c) => {
    check(c, 'backup.download', true);
    const id = runId(c);
    const file = await service.runFile(id).catch(httpError);
    await log(c, 'backup.downloaded', id, { fileName: file.fileName, sizeBytes: file.sizeBytes });
    return new Response(Readable.toWeb(createReadStream(file.file)) as ReadableStream, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(file.sizeBytes),
        'Content-Disposition': `attachment; filename="${file.fileName}"`,
        'Cache-Control': 'no-store',
      },
    });
  });

  r.post('/:id/restore', async (c) => {
    check(c, 'backup.restore', true);
    const id = runId(c);
    await parseBody(c, restoreRequest);
    await service.runFile(id).catch(httpError);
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

const FLAG_CACHE_MS = 2000;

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
    if (Date.now() - cached.at < FLAG_CACHE_MS) return cached.on;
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
