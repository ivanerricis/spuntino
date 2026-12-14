/**
 * Spuntino command line (runs on the server as the service user).
 * Commands arrive in later phases: migrate, admin:create, admin:reset, backup tick|run|restore, doctor.
 */
import { APP_VERSION } from '../server/version';

const [command] = process.argv.slice(2);

switch (command) {
  case 'version':
  case '--version':
    console.log(APP_VERSION);
    break;
  default:
    console.log(
      `spuntino ${APP_VERSION}\n\nUso: spuntino <comando>\n\nComandi:\n  version   mostra la versione installata`,
    );
    process.exit(command ? 64 : 0);
}
