import { serve } from '@hono/node-server';
import { createApp } from './app';
import { ConfigError, loadConfig } from './config';
import { createLogger } from './logger';
import { APP_VERSION } from './version';

function start() {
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
  const app = createApp({ config, logger });

  const server = serve({ fetch: app.fetch, hostname: config.HOST, port: config.PORT }, (info) => {
    logger.info(
      { version: APP_VERSION, address: info.address, port: info.port, baseUrl: config.APP_BASE_URL },
      'spuntino avviato',
    );
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'arresto in corso');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start();
