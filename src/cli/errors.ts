/**
 * Readable failure reasons for the CLI. Only fixed sentences come out: an error's message or detail can hold
 * SQL, row values or secrets (psql's output, a failed query with its parameters), so they are never printed.
 */
import type { BackupErrorCode } from '@shared/backup';
import { BackupError, classifyError } from '../server/backup/tools';

const REASONS: Record<BackupErrorCode, string> = {
  busy: 'è già in corso un altro backup o ripristino',
  tool_missing: 'manca un programma sul server (controlla con spuntino doctor)',
  database: 'errore del database',
  encrypt: 'cifratura non riuscita o APP_SECRET_KEY diversa da quella del backup',
  archive: 'archivio non creato',
  verify_failed: 'la verifica del backup non è riuscita',
  disk_full: 'spazio su disco esaurito',
  permission: 'permessi insufficienti su un file o una cartella',
  not_found: 'file non trovato',
  checksum: 'il file è alterato o danneggiato',
  invalid_archive: 'il file non è un backup valido di Spuntino',
  schema_newer: "il backup viene da una versione più recente dell'app",
  interrupted: 'operazione interrotta',
  timeout: 'tempo scaduto',
  network: 'server remoto non raggiungibile',
  smb_auth: 'accesso al NAS rifiutato (utente o password)',
  smb_share: 'condivisione del NAS non trovata',
  smb_path: 'cartella del NAS non accessibile',
  smb_exists: 'sul NAS c’è già un file con lo stesso nome',
  cloud_config: 'configurazione del cloud non valida',
  cloud_auth: 'accesso al cloud rifiutato',
  cloud_path: 'cartella del cloud non accessibile',
  cloud_quota: 'spazio sul cloud esaurito',
  cloud_unsupported: 'il servizio cloud non supporta questa operazione',
  cloud_exists: 'sul cloud c’è già un file con lo stesso nome',
  unknown: 'errore imprevisto (controlla con spuntino doctor)',
};

/** The sentence for a stored or returned code; anything else counts as unknown. */
export function reasonFor(code: unknown): string {
  return typeof code === 'string' && Object.hasOwn(REASONS, code) ? REASONS[code as BackupErrorCode] : REASONS.unknown;
}

/** For an error thrown by a command. A database that does not answer explains any of them. */
export async function failureReason(err: unknown, ping: () => Promise<boolean>): Promise<string> {
  if (!(await ping())) return 'database non raggiungibile (controlla che PostgreSQL sia attivo e DATABASE_URL)';
  return reasonFor((err instanceof BackupError ? err : classifyError(err)).code);
}

/** Logger of the backup service in the CLI: the fixed message and the reason on stderr, never the fields. */
export function cliLogger(write: (line: string) => void = (line) => console.error(line)) {
  const log = (fields: unknown, message?: string) => {
    const code = (fields as { code?: unknown } | null)?.code;
    const text = message ?? (typeof fields === 'string' ? fields : 'errore');
    write(code === undefined ? text : `${text}: ${reasonFor(code)}`);
  };
  return { info() {}, warn: log, error: log };
}
