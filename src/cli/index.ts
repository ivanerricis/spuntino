/**
 * Spuntino command line (runs on the server as the service user).
 * Commands arriving in later phases: backup tick|run|restore, doctor.
 */
import { UserCommandError, createAdmin, resetPassword } from '../server/auth/users';
import { createDatabase } from '../server/db/client';
import { runMigrations } from '../server/db/migrate';
import { runMaintenance } from '../server/maintenance';
import { APP_VERSION } from '../server/version';

const [command, sub, arg] = process.argv.slice(2);

function requireDatabaseUrl(): string {
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL non impostata');
    process.exit(78);
  }
  return process.env.DATABASE_URL;
}

/** Runs a command with a short-lived connection pool. */
async function withDatabase(run: (db: ReturnType<typeof createDatabase>['db']) => Promise<void>): Promise<void> {
  const database = createDatabase(requireDatabaseUrl(), { max: 2 });
  try {
    await run(database.db);
  } catch (err) {
    if (err instanceof UserCommandError) {
      const messages = {
        invalid_username: 'Nome utente non valido: 3-32 caratteri tra a-z, 0-9, punto, trattino e underscore.',
        exists: 'Esiste già un utente con questo nome.',
        not_found: 'Utente non trovato.',
      };
      console.error(messages[err.reason]);
      process.exitCode = 1;
      return;
    }
    throw err;
  } finally {
    await database.close();
  }
}

/** The temporary password goes to stdout exactly once (for the installer script); it is never logged. */
function printTemporaryPassword(username: string, password: string): void {
  console.log(`Utente: ${username}`);
  console.log(`Password temporanea: ${password}`);
  console.log('Annotala ora: non verrà mostrata di nuovo. Va cambiata al primo accesso.');
}

switch (command) {
  case 'db':
    if (sub !== 'migrate') usage(64);
    await runMigrations(requireDatabaseUrl());
    console.log('Migrazioni applicate.');
    break;
  case 'admin':
    if (!arg || (sub !== 'create' && sub !== 'reset-password')) usage(64);
    await withDatabase(async (db) => {
      const result = sub === 'create' ? await createAdmin(db, arg) : await resetPassword(db, arg);
      printTemporaryPassword(result.username, result.temporaryPassword);
      if (sub === 'create')
        console.log('Al primo accesso dovrai cambiare la password e attivare la verifica in due passaggi.');
    });
    break;
  case 'sessions':
    if (sub !== 'purge') usage(64);
    await withDatabase(async (db) => {
      // Also runs automatically inside the server every 6 hours; this is the manual trigger.
      const removed = await runMaintenance(db);
      console.log(`Sessioni scadute rimosse: ${removed.sessions}.`);
    });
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
    `spuntino ${APP_VERSION}

Uso: spuntino <comando>

Comandi:
  version                          mostra la versione installata
  db migrate                       applica le migrazioni del database
  admin create <utente>            crea un amministratore con password temporanea (mostrata una sola volta)
  admin reset-password <utente>    nuova password temporanea, sessioni revocate
  sessions purge                   rimuove sessioni scadute, blocchi di accesso e audit oltre 90 giorni`,
  );
  process.exit(code);
}
