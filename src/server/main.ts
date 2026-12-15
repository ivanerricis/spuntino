import { serve } from '@hono/node-server';
import { createApp } from './app';
import { ConfigError, loadConfig } from './config';
import { createDatabase } from './db/client';
import { runMigrations } from './db/migrate';
import { createLogger } from './logger';
import { startMaintenance } from './maintenance';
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

  let database: ReturnType<typeof createDatabase> | undefined;
  if (config.DATABASE_URL) {
    try {
      await runMigrations(config.DATABASE_URL);
    } catch (err) {
      logger.fatal({ err }, 'migrazioni del database non riuscite');
      process.exit(1);
    }
    database = createDatabase(config.DATABASE_URL);
  } else {
    logger.warn('DATABASE_URL non impostata: avvio senza database (solo sviluppo)');
  }

  const app = createApp({
    config,
    logger,
    ...(database ? { db: database.db } : {}),
    readinessChecks: database ? { database: database.ping } : {},
  });

  // Expired sessions, stale throttle rows and old audit entries: removed automatically.
  const stopMaintenance = database
    ? startMaintenance(database.db, logger, { uploadsDir: config.uploadsDir })
    : () => {};

  const server = serve({ fetch: app.fetch, hostname: config.HOST, port: config.PORT }, (info) => {
    logger.info(
      { version: APP_VERSION, address: info.address, port: info.port, baseUrl: config.APP_BASE_URL },
      'spuntino avviato',
    );
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'arresto in corso');
    stopMaintenance();
    server.close(() => {
      void (database?.close() ?? Promise.resolve()).finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

void start();
