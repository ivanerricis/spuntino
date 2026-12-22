import pino, { type Logger } from 'pino';

/**
 * Paths that must never reach the logs. Covers credentials, 2FA codes, session tokens, SMB and cloud secrets.
 * Wildcards reach one level only: the real rule is NEVER log request bodies or whole user objects,
 * log explicit fields instead. Generic names such as `code` are not redacted on purpose, so error codes
 * (ENOENT, Postgres 23505...) stay visible. Tested in logger.test.ts: add a test when adding a path.
 */
export const REDACT_PATHS = [
  'password',
  '*.password',
  'newPassword',
  '*.newPassword',
  'currentPassword',
  '*.currentPassword',
  'totp',
  '*.totp',
  'totpCode',
  '*.totpCode',
  'recoveryCode',
  '*.recoveryCode',
  'token',
  '*.token',
  'secret',
  '*.secret',
  'smbPassword',
  '*.smbPassword',
  // Cloud destinations: the pasted rclone configuration holds tokens and keys.
  'config',
  '*.config',
  // SMTP credentials (nodemailer calls the password `pass`).
  'pass',
  '*.pass',
  '*.auth.pass',
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  'headers.cookie',
  'headers.authorization',
];

export function createLogger(level: string, destination?: pino.DestinationStream): Logger {
  return pino(
    {
      level,
      base: { app: 'spuntino' },
      redact: { paths: REDACT_PATHS, censor: '[redacted]' },
      timestamp: pino.stdTimeFunctions.isoTime,
    },
    destination,
  );
}
