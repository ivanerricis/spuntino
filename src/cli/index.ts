/**
 * Spuntino command line (runs on the server as the service user).
 * In production the /usr/local/bin/spuntino wrapper runs it as the service user with the service's env file.
 */
import path from 'node:path';
import { keyFromBase64 } from '../server/auth/secret-box';
import { UserCommandError, createAdmin, resetPassword } from '../server/auth/users';
import { TEMPORARY_PASSWORD_DAYS } from '../shared/auth';
import { BackupService, MAINTENANCE_FLAG_CACHE_MS } from '../server/backup/service';
import { BackupError } from '../server/backup/tools';
import {
  clockCheck,
  databaseChecks,
  folderChecks,
  formatChecks,
  proxyCheck,
  rcloneCheck,
  toolChecks,
  tunnelChecks,
  type Check,
} from './doctor';
import { ConfigError, loadConfig } from '../server/config';
import { cliLogger, failureReason, reasonFor } from './errors';
import { notifyPasswordReset } from './password-notice';
import { createDatabase } from '../server/db/client';
import { EmailService } from '../server/email/service';
import { createLogger } from '../server/logger';
import { runMigrations } from '../server/db/migrate';
import { defaultUploadsDir, runMaintenance } from '../server/maintenance';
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
async function withDatabase(
  run: (db: ReturnType<typeof createDatabase>['db'], ping: () => Promise<boolean>) => Promise<void>,
): Promise<void> {
  const database = createDatabase(requireDatabaseUrl(), { max: 2 });
  try {
    await run(database.db, () => database.ping());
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
  console.log(
    `Annotala ora: non verrà mostrata di nuovo. Vale ${TEMPORARY_PASSWORD_DAYS} giorni e va cambiata al primo accesso.`,
  );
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
        console.log(
          "Al primo accesso dovrai cambiare la password, aggiungere un'email e attivare la verifica in due passaggi.",
        );
      // After the password is on screen: a slow SMTP server must not hold it back.
      else if ((await notifyPasswordReset(db, result.id)) === 'failed')
        console.error("Avviso per email all'utente non inviato: controlla le impostazioni email.");
    });
    break;
  case 'sessions':
    if (sub !== 'purge') usage(64);
    await withDatabase(async (db) => {
      // Also runs automatically inside the server every 6 hours; this is the manual trigger.
      const removed = await runMaintenance(db, new Date(), defaultUploadsDir());
      console.log(`Sessioni scadute rimosse: ${removed.sessions}.`);
      if (removed.orphans > 0) console.log(`File non più collegati spostati: ${removed.orphans}.`);
    });
    break;
  case 'backup':
    await backupCommand(sub, arg);
    break;
  case 'doctor':
    await doctorCommand();
    break;
  case 'version':
  case '--version':
    console.log(APP_VERSION);
    break;
  default:
    usage(command ? 64 : 0);
}

/** Backups use the full configuration (BACKUP_DIR, UPLOADS_DIR, APP_SECRET_KEY), like the server. */
async function backupCommand(action: string | undefined, file: string | undefined): Promise<void> {
  if (!action || !['run', 'tick', 'list', 'restore', 'identity'].includes(action)) usage(64);
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(78);
    }
    throw err;
  }
  if (!config.APP_SECRET_KEY) {
    console.error('APP_SECRET_KEY non impostata');
    process.exit(78);
  }
  await withDatabase(async (db, ping) => {
    const mail = new EmailService({
      db,
      config,
      logger: createLogger('silent'),
      now: () => new Date(),
      secretKey: keyFromBase64(config.APP_SECRET_KEY!),
    });
    const service = new BackupService({
      db,
      logger: cliLogger(),
      databaseUrl: requireDatabaseUrl(),
      secretKey: keyFromBase64(config.APP_SECRET_KEY!),
      backupDir: config.backupDir,
      uploadsDir: config.uploadsDir,
      dockerContainer: config.PG_TOOLS_DOCKER,
      smbDockerContainer: config.SMB_TOOLS_DOCKER,
      rcloneDockerContainer: config.RCLONE_TOOLS_DOCKER,
      // The server process learns of a restore from the database, at most this much later.
      maintenanceSettleMs: MAINTENANCE_FLAG_CACHE_MS + 500,
      // Waited for: the command exits right after.
      notify: (kind) => mail.notifyAdmins(kind),
    });
    try {
      switch (action) {
        case 'identity':
          // For decrypting a downloaded backup by hand: age -d -i <file-with-this-key> backup.tar.age | tar -x
          console.log(service.keys.identity);
          console.error(`Chiave pubblica: ${service.keys.recipient}`);
          console.error('Chiave segreta: non incollarla in chat o in ticket, conservala come APP_SECRET_KEY.');
          return;
        case 'list': {
          const { runs } = await service.overview();
          for (const r of runs) {
            console.log(
              [r.startedAt, r.trigger, r.status, r.fileName ?? '-', r.sizeBytes ?? '-', r.errorCode ?? ''].join('\t'),
            );
          }
          return;
        }
        case 'tick': {
          // For a systemd timer, as an alternative to the scheduler inside the server.
          await service.markInterrupted();
          const later = await service.resumeCopies();
          if (later.copied > 0) console.log(`Copie in attesa completate: ${later.copied}.`);
          if (later.failed > 0) {
            console.error(`Copie in attesa non riuscite: ${later.failed}.`);
            process.exitCode = 1;
          }
          const runId = await service.tick();
          const run = runId ? (await service.overview()).runs.find((r) => r.id === runId) : undefined;
          if (run?.status === 'failed') {
            console.error(`Backup pianificato non riuscito: ${reasonFor(run.errorCode)}`);
            process.exitCode = 1;
          } else console.log(runId ? `Backup pianificato eseguito (${runId}).` : 'Nessun backup dovuto.');
          return;
        }
        case 'run': {
          // --pre-update: the backup deploy/update.sh takes with the old release, before switching.
          if (file !== undefined && file !== '--pre-update') usage(64);
          const { done } = await service.backup({ trigger: file === '--pre-update' ? 'pre_update' : 'manual' });
          const outcome = await done;
          if (outcome.status === 'success')
            console.log(`Backup creato: ${path.join(config.backupDir, outcome.fileName!)}`);
          else {
            console.error(`Backup non riuscito: ${reasonFor(outcome.errorCode)}`);
            process.exitCode = 1;
          }
          return;
        }
        case 'restore': {
          if (!file) usage(64);
          console.log('Ripristino: prima viene fatto un backup di sicurezza, poi tutti dovranno accedere di nuovo.');
          const { done } = await service.restore({ file: path.resolve(file) }, { actorId: null });
          const status = await done;
          if (status.status === 'success') console.log('Ripristino completato.');
          if (status.recoveredOff)
            console.log(
              'NAS, cloud e pianificazione presi dal backup sono spenti: riaccendili in Amministrazione → Backup quando il vecchio server è fermo.',
            );
          if (status.status !== 'success') {
            console.error(
              status.committed
                ? `Ripristino non completato: ${reasonFor(status.errorCode)}. Il database è già stato sostituito: se qualcosa non va, ripristina il backup di sicurezza appena creato (spuntino backup list).`
                : `Ripristino non riuscito: ${reasonFor(status.errorCode)}. Il database non è stato modificato.`,
            );
            process.exitCode = 1;
          }
          return;
        }
      }
    } catch (err) {
      if (err instanceof BackupError && err.code === 'busy') {
        console.error('È già in corso un backup o un ripristino.');
        process.exitCode = 75;
        return;
      }
      // Never the error itself: its message can hold SQL, row values or secrets.
      console.error(`Operazione non riuscita: ${await failureReason(err, ping)}`);
      process.exitCode = 1;
    }
  });
}
async function doctorCommand(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.log(formatChecks([{ name: 'configurazione', status: 'fail', detail: err.message.replace(/\n/g, ' ') }]));
      process.exit(1);
    }
    throw err;
  }
  const checks: Check[] = [
    { name: 'versione', status: 'ok', detail: APP_VERSION },
    {
      name: 'configurazione',
      status: config.isProduction || config.APP_BASE_URL.startsWith('https://') ? 'ok' : 'warn',
      detail: `${config.APP_BASE_URL} (${config.NODE_ENV})`,
    },
  ];
  let serverMajor: number | null = null;
  let cloudInUse = false;
  if (config.DATABASE_URL) {
    const db = await databaseChecks(config.DATABASE_URL);
    checks.push(...db.checks);
    serverMajor = db.serverMajor;
    cloudInUse = db.cloudInUse;
  } else checks.push({ name: 'database', status: 'fail', detail: 'DATABASE_URL non impostata' });
  if (!config.PG_TOOLS_DOCKER) checks.push(...toolChecks(undefined, serverMajor));
  if (!config.RCLONE_TOOLS_DOCKER) checks.push(rcloneCheck(undefined, cloudInUse));
  checks.push(...folderChecks(config), clockCheck(), proxyCheck(config), ...tunnelChecks(config));
  console.log(formatChecks(checks));
  if (checks.some((c) => c.status === 'fail')) process.exitCode = 1;
}
function usage(code: number): never {
  console.log(
    `spuntino ${APP_VERSION}

Uso: spuntino <comando>

Comandi:
  version                          mostra la versione installata
  doctor                           controlla database, migrazioni, strumenti di backup, cartelle, orologio e tunnel
  db migrate                       applica le migrazioni del database
  admin create <utente>            crea un amministratore con password temporanea (mostrata una sola volta)
  admin reset-password <utente>    nuova password temporanea, sessioni revocate
  sessions purge                   fa subito la pulizia periodica: sessioni e blocchi scaduti, registro oltre 90 giorni,
                                   cestino e account da eliminare oltre 30 giorni, foto non più collegate
  backup run [--pre-update]        crea subito un backup cifrato in BACKUP_DIR (--pre-update: prima di un aggiornamento)
  backup tick                      esegue il backup pianificato se è dovuto (per un timer systemd)
  backup list                      elenca i backup
  backup restore <file>            ripristina un backup (prima ne crea uno di sicurezza)
  backup identity                  stampa la chiave per decifrare a mano un backup scaricato`,
  );
  process.exit(code);
}
