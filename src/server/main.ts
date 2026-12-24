import { serve } from '@hono/node-server';
import { createApp } from './app';
import { keyFromBase64 } from './auth/secret-box';
import { BackupService, startBackupScheduler } from './backup/service';
import { ConfigError, loadConfig } from './config';
import { exitOnCrash } from './crash';
import { createDatabase, STATEMENT_TIMEOUT_MS } from './db/client';
import { runMigrations } from './db/migrate';
import { EmailService } from './email/service';
import { createLogger } from './logger';
import { startMaintenance } from './maintenance';
import { startOvertureScheduler } from './overture/scheduler';
import { OvertureService } from './overture/service';
import { startUpdateScheduler, UpdateService } from './updater';
import { UpdateChecker } from './updates';
import { APP_VERSION } from './version';

async function start() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(78); // EX_CONFIG: systemd will not restart-loop on a broken configuration
    }
    throw err;
  }

  const logger = createLogger(config.LOG_LEVEL);
  exitOnCrash(logger);

  let database: ReturnType<typeof createDatabase> | undefined;
  if (config.DATABASE_URL) {
    try {
      await runMigrations(config.DATABASE_URL);
    } catch (err) {
      logger.fatal({ err }, 'migrazioni del database non riuscite');
      process.exit(1);
    }
    database = createDatabase(config.DATABASE_URL, { statementTimeoutMs: STATEMENT_TIMEOUT_MS });
  } else {
    logger.warn('DATABASE_URL non impostata: avvio senza database (solo sviluppo)');
  }

  const overture = database ? new OvertureService({ db: database.db, logger, repo: config.updateRepo }) : undefined;
  const mail =
    database && config.APP_SECRET_KEY
      ? new EmailService({
          db: database.db,
          config,
          logger,
          now: () => new Date(),
          secretKey: keyFromBase64(config.APP_SECRET_KEY),
        })
      : undefined;
  const backup =
    database && config.DATABASE_URL && config.APP_SECRET_KEY
      ? new BackupService({
          db: database.db,
          logger,
          databaseUrl: config.DATABASE_URL,
          secretKey: keyFromBase64(config.APP_SECRET_KEY),
          backupDir: config.backupDir,
          uploadsDir: config.uploadsDir,
          dockerContainer: config.PG_TOOLS_DOCKER,
          smbDockerContainer: config.SMB_TOOLS_DOCKER,
          rcloneDockerContainer: config.RCLONE_TOOLS_DOCKER,
          notify: async (kind) => mail?.background(() => mail.notifyAdmins(kind)),
          ...(overture ? { overture } : {}),
        })
      : undefined;

  const updates = config.updateRepo
    ? new UpdateChecker({ repo: config.updateRepo, currentVersion: APP_VERSION, logger })
    : undefined;
  const stopUpdates = updates ? updates.start() : () => {};
  const updater = database
    ? new UpdateService({
        db: database.db,
        logger,
        requestDir: config.updateRequestDir,
        stateDir: config.updateStateDir,
        updates,
      })
    : undefined;

  const app = createApp({
    config,
    logger,
    ...(backup ? { backup } : {}),
    ...(updates ? { updates } : {}),
    ...(updater ? { updater } : {}),
    ...(overture ? { overture } : {}),
    ...(database ? { db: database.db } : {}),
    readinessChecks: database ? { database: database.ping } : {},
  });

  // Expired sessions, stale throttle rows and old audit entries: removed automatically.
  const stopMaintenance = database
    ? startMaintenance(database.db, logger, { uploadsDir: config.uploadsDir })
    : () => {};
  // A restore that crashed must not leave the API answering 503 after a restart.
  if (backup)
    await backup
      .markInterrupted()
      .catch((err: unknown) => logger.error({ err }, 'pulizia dei backup interrotti non riuscita'));
  // Scheduled backups: checked once a minute inside the server (the CLI `backup tick` does the same check).
  const stopBackups = backup ? startBackupScheduler(backup, logger) : () => {};
  // Update from the admin panel: reports finished runs and, at the scheduled time, asks for a newer release.
  const stopUpdater = updater ? startUpdateScheduler(updater, logger) : () => {};
  // Extra venues from Overture Maps: looks for a new monthly release once a day and imports the picked regions.
  const stopOverture = overture ? startOvertureScheduler(overture, logger) : () => {};

  const server = serve({ fetch: app.fetch, hostname: config.HOST, port: config.PORT }, (info) => {
    logger.info(
      { version: APP_VERSION, address: info.address, port: info.port, baseUrl: config.APP_BASE_URL },
      'spuntino avviato',
    );
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'arresto in corso');
    stopMaintenance();
    stopBackups();
    stopUpdater();
    stopOverture();
    stopUpdates();
    server.close(() => {
      void (database?.close() ?? Promise.resolve()).finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

void start();
