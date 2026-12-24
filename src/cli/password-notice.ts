import { keyFromBase64 } from '../server/auth/secret-box';
import { loadConfig } from '../server/config';
import type { Database } from '../server/db/client';
import type { MailTransportFactory } from '../server/email/mailer';
import { EmailService } from '../server/email/service';
import { createLogger } from '../server/logger';

/**
 * The same email the admin panel sends after a password reset, waited for because the command exits right after.
 * Without the server's configuration (a bare DATABASE_URL, as in development) there is no email service: skipped.
 * Never throws: the reset has already happened.
 */
export async function notifyPasswordReset(
  db: Database,
  userId: string,
  opts: { env?: NodeJS.ProcessEnv; transport?: MailTransportFactory } = {},
): Promise<'done' | 'skipped' | 'failed'> {
  let config;
  try {
    config = loadConfig(opts.env ?? process.env);
  } catch {
    return 'skipped';
  }
  if (!config.APP_SECRET_KEY) return 'skipped';
  try {
    const mail = new EmailService({
      db,
      config,
      // Only background sends log, and nothing is sent in the background here.
      logger: createLogger('silent'),
      now: () => new Date(),
      secretKey: keyFromBase64(config.APP_SECRET_KEY),
      ...(opts.transport ? { transport: opts.transport } : {}),
    });
    await mail.notifySecurity('password_reset_admin', userId);
    return 'done';
  } catch {
    // Never the error itself: SMTP messages may echo addresses.
    return 'failed';
  }
}
