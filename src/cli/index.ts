/**
 * Spuntino command line (runs on the server as the service user).
 * Commands arriving in later phases: admin:create, admin:reset, backup tick|run|restore, doctor.
 */
import { runMigrations } from '../server/db/migrate';
import { APP_VERSION } from '../server/version';

const [command, sub] = process.argv.slice(2);

switch (command) {
  case 'db':
    if (sub !== 'migrate') usage(64);
    if (!process.env.DATABASE_URL) {
      console.error('DATABASE_URL non impostata');
      process.exit(78);
    }
    await runMigrations(process.env.DATABASE_URL);
    console.log('Migrazioni applicate.');
    break;
  case 'version':
  case '--version':
    console.log(APP_VERSION);
    break;
  default:
    usage(command ? 64 : 0);
}

function usage(code: number): never {
  console.log(
    `spuntino ${APP_VERSION}\n\nUso: spuntino <comando>\n\nComandi:\n  version      mostra la versione installata\n  db migrate   applica le migrazioni del database`,
  );
  process.exit(code);
}
