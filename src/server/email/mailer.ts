import nodemailer from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import type { SmtpSecurity } from '../../shared/email';

export const SMTP_TIMEOUT_MS = 10_000;

export interface SmtpConfig {
  host: string;
  port: number;
  security: SmtpSecurity;
  username: string | null;
  password: string | null;
}

export interface MailAttachment {
  filename: string;
  content: Buffer;
  cid: string;
}

export interface OutgoingMail {
  from: { name: string; address: string };
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: MailAttachment[];
}

export interface MailTransport {
  sendMail(mail: OutgoingMail): Promise<unknown>;
  close(): void;
}

/** Injectable: integration tests capture the messages instead of talking to a server. */
export type MailTransportFactory = (options: SMTPTransport.Options) => MailTransport;

export function transportOptions(smtp: SmtpConfig): SMTPTransport.Options {
  return {
    // IPv6 literals are written with brackets in the settings, without them for the socket.
    host: smtp.host.replace(/^\[(.*)\]$/, '$1'),
    port: smtp.port,
    secure: smtp.security === 'tls',
    // 'starttls' never falls back to clear text; 'none' never upgrades (local relays with broken TLS).
    requireTLS: smtp.security === 'starttls',
    ignoreTLS: smtp.security === 'none',
    ...(smtp.username ? { auth: { user: smtp.username, pass: smtp.password ?? '' } } : {}),
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
    dnsTimeout: SMTP_TIMEOUT_MS,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}

export const createSmtpTransport: MailTransportFactory = (options) => {
  const transport = nodemailer.createTransport(options);
  return {
    sendMail: (mail) => transport.sendMail(mail),
    close: () => transport.close(),
  };
};
