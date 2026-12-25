import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { Logger } from 'pino';
import { RESET_PASSWORD_PATH, VERIFY_EMAIL_PATH, type AccountLocale } from '../../shared/auth';
import { BACKUP_PAGE_PATH } from '../../shared/backup';
import { decrypt } from '../auth/secret-box';
import { absoluteUrl, type AppConfig } from '../config';
import type { Database } from '../db/client';
import { emailSettings, userPreferences, users, type EmailTokenKind } from '../db/schema';
import {
  createSmtpTransport,
  transportOptions,
  type MailAttachment,
  type MailTransportFactory,
  type SmtpConfig,
} from './mailer';
import { LOGO_CID, renderEmail, type AdminEmailKind, type EmailKind, type SecurityEmailKind } from './templates';
import { issueToken } from './tokens';

export type EmailSettingsRow = typeof emailSettings.$inferSelect;

/** Enabled with a server and a sender: links and "password dimenticata" work. */
export const isConfigured = (row: EmailSettingsRow | undefined): boolean =>
  !!row?.enabled && !!row.host && !!row.fromAddress;

const LINK_PATHS: Record<EmailTokenKind, string> = {
  verify_email: VERIFY_EMAIL_PATH,
  reset_password: RESET_PASSWORD_PATH,
};

function hideSecret(message: string, username: string | null, password: string): string {
  const base64 = (value: string) => Buffer.from(value).toString('base64');
  return [password, base64(password), base64(`\0${username ?? ''}\0${password}`)].reduce(
    (text, secret) => text.replaceAll(secret, '***'),
    message,
  );
}

export interface EmailServiceDeps {
  db: Database;
  config: AppConfig;
  logger: Logger;
  now: () => Date;
  secretKey: Buffer;
  transport?: MailTransportFactory;
  /** Told about every task started by `background`, so tests can wait for it. */
  onBackground?: (task: Promise<void>) => void;
}

export class EmailService {
  constructor(private readonly deps: EmailServiceDeps) {}

  async settings(): Promise<EmailSettingsRow | undefined> {
    const [row] = await this.deps.db.select().from(emailSettings).where(eq(emailSettings.id, 1));
    return row;
  }

  async enabled(): Promise<boolean> {
    return isConfigured(await this.settings());
  }

  /**
   * Work the response must not wait for: an SMTP server can take seconds, and the time taken would tell
   * whether an account exists. Failures are only logged.
   */
  background(task: () => Promise<void>): void {
    const running = task().catch((err: unknown) => {
      // Explicit fields only: the messages of SMTP and database errors may echo addresses and query values.
      const { code, responseCode, command } = (err ?? {}) as Record<'code' | 'responseCode' | 'command', unknown>;
      this.deps.logger.error({ code, responseCode, command }, 'invio email non riuscito');
    });
    this.deps.onBackground?.(running);
  }

  /** Creates a new link (superseding the older ones) and emails it. */
  async sendLink(kind: EmailTokenKind, userId: string, to: string): Promise<void> {
    const { db, config, now } = this.deps;
    const token = await issueToken(db, { userId, kind, email: to, now: now() });
    const link = absoluteUrl(config, `${LINK_PATHS[kind]}#token=${token}`);
    await this.send(kind, to, await this.localeOf(userId), { link });
  }

  /**
   * Tells the account's owner that something about their access changed. Only with email turned on and, unless
   * `to` names an address (the one just replaced or just confirmed), only to the confirmed address.
   */
  async notifySecurity(kind: SecurityEmailKind, userId: string, to?: string, at = this.deps.now()): Promise<void> {
    if (!(await this.enabled())) return;
    let address = to;
    if (address === undefined) {
      const [user] = await this.deps.db
        .select({ email: users.email, verifiedAt: users.emailVerifiedAt })
        .from(users)
        .where(eq(users.id, userId));
      if (!user?.email || !user.verifiedAt) return;
      address = user.email;
    }
    await this.send(kind, address, await this.localeOf(userId), { at });
  }

  /** notifySecurity after the response; call it once the change is committed. */
  securityNotice(kind: SecurityEmailKind, userId: string, to?: string): void {
    const at = this.deps.now();
    this.background(() => this.notifySecurity(kind, userId, to, at));
  }

  /**
   * Tells every active admin with a confirmed address about a backup problem. One address that is refused does not
   * keep the message from the others; the first error is thrown at the end.
   */
  async notifyAdmins(kind: AdminEmailKind, at = this.deps.now()): Promise<void> {
    if (!(await this.enabled())) return;
    const admins = await this.deps.db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(and(eq(users.role, 'admin'), eq(users.status, 'active'), isNotNull(users.emailVerifiedAt)));
    const link = absoluteUrl(this.deps.config, BACKUP_PAGE_PATH);
    const errors: unknown[] = [];
    for (const { id, email } of admins) {
      if (!email) continue;
      await this.send(kind, email, await this.localeOf(id), { link, at }).catch((err: unknown) => errors.push(err));
    }
    if (errors.length > 0) throw errors[0];
  }

  private async localeOf(userId: string): Promise<AccountLocale> {
    const [prefs] = await this.deps.db
      .select({ locale: userPreferences.locale })
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId));
    return prefs?.locale === 'en' ? 'en' : 'it';
  }

  /** Sends with the saved settings (also while disabled, for the test email). Throws on any SMTP problem. */
  async send(
    kind: EmailKind,
    to: string,
    locale: AccountLocale,
    extra: { link?: string; at?: Date } = {},
  ): Promise<void> {
    const row = await this.settings();
    if (!row?.host || !row.fromAddress) throw new Error('email not configured');
    const logo = await this.logo();
    const message = renderEmail(kind, { locale, logo: logo !== null, ...extra });
    const smtp: SmtpConfig = {
      host: row.host,
      port: row.port,
      security: row.security,
      username: row.username,
      password: row.passwordEnc ? decrypt(this.deps.secretKey, row.passwordEnc) : null,
    };
    const transport = (this.deps.transport ?? createSmtpTransport)(transportOptions(smtp));
    try {
      await transport.sendMail({
        from: { name: row.fromName, address: row.fromAddress },
        to,
        ...message,
        ...(logo ? { attachments: [logo] } : {}),
      });
    } catch (err) {
      // The server's answer is shown to admins: it must not carry the password, in clear or as sent by AUTH.
      if (err instanceof Error && smtp.password) err.message = hideSecret(err.message, smtp.username, smtp.password);
      throw err;
    } finally {
      transport.close();
    }
  }

  /** The PWA icon, attached to the message so it shows without loading anything; null = text wordmark. */
  private async logo(): Promise<MailAttachment | null> {
    for (const dir of [this.deps.config.STATIC_DIR, 'public']) {
      try {
        const content = await readFile(path.resolve(dir, 'icon-192.png'));
        return { filename: 'spuntino.png', content, cid: LOGO_CID };
      } catch {
        // Not there: try the next folder.
      }
    }
    return null;
  }
}
