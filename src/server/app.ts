import { createAchievementRoutes } from './achievements/routes';
import { createAdminRoutes } from './admin/routes';
import { createEmailAdminRoutes } from './admin/email-routes';
import { createEmailRoutes } from './auth/email-routes';
import type { MailTransportFactory } from './email/mailer';
import { EmailService } from './email/service';
import { createBackupRoutes, createMaintenanceRoutes, maintenanceGuard } from './backup/routes';
import { BackupService } from './backup/service';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { requestId } from 'hono/request-id';
import { secureHeaders } from 'hono/secure-headers';
import type { Logger } from 'pino';
import { REQUEST_ID_HEADER, UPDATE_HEADER, VERSION_HEADER } from '@shared/constants';
import type { HealthInfo, VersionInfo } from '@shared/api-types';
import type { FetchLike } from './auth/hibp';
import type { AuthDeps } from './auth/context';
import { sessionMiddleware, stepGuard } from './auth/middleware';
import { createAuthRoutes } from './auth/routes';
import { createCategoryRoutes } from './categories/routes';
import { createPhotoRoutes } from './media/routes';
import { uploadAware, uploadGuard } from './media/upload';
import { createCspProvider } from './maps/csp';
import { createListRoutes } from './lists/routes';
import { createMapRoutes } from './maps/routes';
import { createPlaceRoutes } from './places/routes';
import { createVisitRoutes } from './places/visit-routes';
import { createProfileRoutes } from './profile/routes';
import { keyFromBase64 } from './auth/secret-box';
import type { AppConfig } from './config';
import type { Database } from './db/client';
import type { AppEnv } from './http/env';
import { ApiException, apiError, dbErrorCode, exceptionResponse } from './http/errors';
import { apiBodyLimit, jsonOnly, originCheck } from './http/origin';
import { createOvertureRoutes } from './admin/overture-routes';
import { createUpdateRoutes } from './admin/update-routes';
import { OvertureService } from './overture/service';
import { UpdateService } from './updater';
import { releaseUrl, type UpdateChecker } from './updates';
import { APP_VERSION } from './version';

export interface AppDeps {
  config: AppConfig;
  logger: Logger;
  /** Readiness probes (database, migrations…). Each returns true when healthy. Filled from Phase 2 on. */
  readinessChecks?: Record<string, () => Promise<boolean>>;
  /** Without a database the API serves only the public routes (development without DATABASE_URL). */
  db?: Database;
  /** Clock, injectable for tests. */
  now?: () => Date;
  /** HTTP client for the HIBP check, injectable for tests; defaults to global fetch when HIBP_ENABLED. */
  hibpFetch?: FetchLike | null;
  /** HTTP client for the geocoder, injectable for tests (never hits the network there); defaults to global fetch. */
  geocodeFetch?: FetchLike;
  /** Backup service (shared with the scheduler in main.ts); created from the config when omitted. */
  backup?: BackupService;
  /** Daily check for a newer release (main.ts starts it); none when UPDATE_CHECK_REPO is off. */
  updates?: UpdateChecker;
  /** Update from the admin panel (shared with its scheduler in main.ts); created from the config when omitted. */
  updater?: UpdateService;
  /** Extra venues from Overture Maps (shared with its scheduler in main.ts); created from the config when omitted. */
  overture?: OvertureService;
  /** SMTP transport, injectable for tests (they capture the messages); defaults to nodemailer. */
  mailTransport?: MailTransportFactory;
  /** Told about emails sent after the response, so tests can wait for them. */
  onBackgroundMail?: (task: Promise<void>) => void;
}

export function createApp({
  config,
  logger,
  readinessChecks = {},
  db,
  now = () => new Date(),
  hibpFetch,
  geocodeFetch,
  backup: backupService,
  updates,
  updater: updaterService,
  overture: overtureService,
  mailTransport,
  onBackgroundMail,
}: AppDeps) {
  const app = new Hono<AppEnv>();

  app.use(requestId({ headerName: REQUEST_ID_HEADER }));

  app.use(
    secureHeaders({
      // No contentSecurityPolicy here: the middleware below sets it (img-src depends on the map tile server).
      strictTransportSecurity: config.isProduction ? 'max-age=63072000; includeSubDomains' : false,
      referrerPolicy: 'strict-origin-when-cross-origin',
      xFrameOptions: 'DENY',
      permissionsPolicy: { camera: [], microphone: [], geolocation: ['self'] },
      crossOriginEmbedderPolicy: false,
    }),
  );

  const buildCsp = createCspProvider({ db });
  app.use(async (c, next) => {
    await next();
    c.header('Content-Security-Policy', await buildCsp());
  });

  // Access log without query strings, bodies or headers (they may carry secrets).
  app.use(async (c, next) => {
    const start = performance.now();
    await next();
    const durationMs = Math.round(performance.now() - start);
    const level = c.res.status >= 500 ? 'error' : 'info';
    logger[level](
      { reqId: c.get('requestId'), method: c.req.method, path: c.req.path, status: c.res.status, durationMs },
      'request',
    );
  });

  app.get('/healthz', (c) => c.json<HealthInfo>({ status: 'ok' }));

  app.get('/readyz', async (c) => {
    const checks: NonNullable<HealthInfo['checks']> = {};
    let healthy = true;
    for (const [name, check] of Object.entries(readinessChecks)) {
      try {
        checks[name] = (await check()) ? 'ok' : 'error';
      } catch {
        checks[name] = 'error';
      }
      if (checks[name] !== 'ok') healthy = false;
    }
    return c.json<HealthInfo>({ status: healthy ? 'ok' : 'error', checks }, healthy ? 200 : 503);
  });

  const api = new Hono<AppEnv>();
  // Set below, with the database: the header middleware only reads it.
  let updater: UpdateService | undefined;
  api.use(async (c, next) => {
    await next();
    c.header(VERSION_HEADER, APP_VERSION);
    // Every client hears that an update is coming, and can tell the users why the server goes away.
    if (updater && (await updater.announced())) c.header(UPDATE_HEADER, 'running');
    // Handlers that serve immutable files (photos) set their own Cache-Control.
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });
  const overture =
    overtureService ?? (db ? new OvertureService({ db, logger, repo: config.updateRepo, now }) : undefined);
  const backup =
    backupService ??
    (db && config.DATABASE_URL && config.APP_SECRET_KEY
      ? new BackupService({
          db,
          logger,
          databaseUrl: config.DATABASE_URL,
          secretKey: keyFromBase64(config.APP_SECRET_KEY),
          backupDir: config.backupDir,
          uploadsDir: config.uploadsDir,
          dockerContainer: config.PG_TOOLS_DOCKER,
          smbDockerContainer: config.SMB_TOOLS_DOCKER,
          rcloneDockerContainer: config.RCLONE_TOOLS_DOCKER,
          ...(overture ? { overture } : {}),
          now,
        })
      : undefined);
  // During a restore the whole API answers 503, except the status the restoring page polls.
  api.use(maintenanceGuard(backup, db));
  api.route('/maintenance', createMaintenanceRoutes(backup));
  api.use(originCheck(config.origin));
  // While an update is asked for or running nobody changes anything: the app shows it, this is the rule.
  // Signing in and out change nothing, and the last one answers by itself that an update is already going on.
  const duringUpdate = ['/auth/login', '/auth/2fa', '/auth/reauth', '/auth/logout', '/admin/updates/run'];
  api.use(async (c, next) => {
    const allowed =
      ['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) || duringUpdate.includes(c.req.path.slice('/api'.length));
    if (allowed || !(await updater?.announced())) return next();
    c.header('Retry-After', '30');
    return c.json(
      apiError('updating', 'Spuntino si sta aggiornando. Riprova tra qualche minuto.', c.get('requestId')),
      503,
    );
  });
  // JSON everywhere, except the upload routes: multipart only, with their own size limit (uploadGuard, below).
  api.use(uploadAware(jsonOnly, apiBodyLimit));
  if (db && config.APP_SECRET_KEY) {
    const deps: AuthDeps = {
      db,
      config,
      logger,
      now,
      hibpFetch: hibpFetch !== undefined ? hibpFetch : config.HIBP_ENABLED ? fetch : null,
      secretKey: keyFromBase64(config.APP_SECRET_KEY),
    };
    api.use(sessionMiddleware(deps));
    api.use(stepGuard);
    // Only now may an upload body be read.
    api.use(uploadGuard);
    const mail = new EmailService({
      ...deps,
      ...(mailTransport ? { transport: mailTransport } : {}),
      ...(onBackgroundMail ? { onBackground: onBackgroundMail } : {}),
    });
    api.route('/auth', createAuthRoutes(deps, mail));
    api.route('/auth', createEmailRoutes(deps, mail));
    api.route('/places', createPlaceRoutes(deps));
    api.route('/lists', createListRoutes(deps));
    api.route('/', createVisitRoutes(deps));
    api.route('/', createPhotoRoutes(deps));
    const categoryRoutes = createCategoryRoutes(deps);
    api.route('/categories', categoryRoutes.user);
    api.route('/admin/categories', categoryRoutes.admin);
    api.route('/profile', createProfileRoutes(deps));
    api.route('/achievements', createAchievementRoutes(deps));
    if (backup) api.route('/admin/backups', createBackupRoutes(deps, backup));
    updater =
      updaterService ??
      new UpdateService({
        db,
        logger,
        requestDir: config.updateRequestDir,
        stateDir: config.updateStateDir,
        updates,
        now,
      });
    api.route('/admin/updates', createUpdateRoutes(deps, updater));
    if (overture) api.route('/admin/overture', createOvertureRoutes(deps, overture));
    api.route('/admin/settings/email', createEmailAdminRoutes(deps, mail));
    api.route('/admin', createAdminRoutes(deps, mail, updates));
    api.route(
      '/',
      createMapRoutes({ ...deps, geocodeFetch: geocodeFetch ?? (fetch as unknown as FetchLike), overture }),
    );
  }
  api.get('/version', (c) =>
    c.json<VersionInfo>({
      name: 'spuntino',
      version: APP_VERSION,
      releaseNotesUrl: config.updateRepo ? releaseUrl(config.updateRepo, APP_VERSION) : null,
    }),
  );
  // Catch-all inside /api so unknown API paths never fall through to the SPA fallback.
  api.all('*', (c) => c.json(apiError('not_found', 'Risorsa non trovata', c.get('requestId')), 404));
  app.route('/api', api);

  // Built client (production / e2e). In development Vite serves the client and proxies /api here.
  const staticRoot = path.resolve(config.STATIC_DIR);
  app.use(
    '/assets/*',
    serveStatic({
      root: path.relative(process.cwd(), staticRoot),
      onFound: (_path, c) => {
        c.header('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }),
  );
  // A file of another release: the page of the app instead of it would only hide the reason.
  app.all('/assets/*', (c) => c.text('Not found', 404, { 'Cache-Control': 'no-store' }));
  // Unhashed names (sw.js, the manifest, icons, index.html): always revalidated, so a release is picked up.
  app.use(
    '*',
    serveStatic({
      root: path.relative(process.cwd(), staticRoot),
      onFound: (_path, c) => {
        c.header('Cache-Control', 'no-cache');
      },
    }),
  );

  // SPA fallback: every other GET returns index.html, never cached so new releases are picked up.
  app.get('*', async (c) => {
    try {
      const html = await readFile(path.join(staticRoot, 'index.html'), 'utf8');
      c.header('Cache-Control', 'no-cache');
      return c.html(html);
    } catch {
      return c.text('Client non compilato: eseguire "pnpm build" oppure usare "pnpm dev".', 404);
    }
  });

  app.onError((err, c) => {
    if (err instanceof ApiException) return exceptionResponse(c, err);
    // A CHECK constraint that slipped past the zod schemas is a client error, never a 500.
    if (dbErrorCode(err) === '23514') {
      return exceptionResponse(c, new ApiException(400, 'validation', { fields: { body: 'auth.errors.invalid' } }));
    }
    // The statement took too long (STATEMENT_TIMEOUT_MS): it was undone, trying again later makes sense.
    if (dbErrorCode(err) === '57014') {
      logger.error({ reqId: c.get('requestId'), err }, 'query interrotta: tempo massimo superato');
      return exceptionResponse(c, new ApiException(503, 'database_busy', { retryAfter: 5 }));
    }
    logger.error({ reqId: c.get('requestId'), err }, 'unhandled error');
    return c.json(apiError('internal_error', 'Errore interno. Riprova più tardi.', c.get('requestId')), 500);
  });

  return app;
}
