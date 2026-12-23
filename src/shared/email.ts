/**
 * SMTP settings shared by client and server (admin panel → Email). Only `zod` here.
 * The password is stored encrypted (secret-box) and never sent back: the DTO only says whether one is set.
 * Error messages are i18n keys (admin.email.errors.*).
 */
import { z } from 'zod';
import { emailSchema } from './auth';

export const SMTP_SECURITY = ['starttls', 'tls', 'none'] as const;
export type SmtpSecurity = (typeof SMTP_SECURITY)[number];
/** Typical port for each security mode, used as the form's default. */
export const SMTP_DEFAULT_PORT: Record<SmtpSecurity, number> = { starttls: 587, tls: 465, none: 25 };

const hostSchema = z
  .string()
  .trim()
  .min(1, 'admin.email.errors.host_required')
  .max(253, 'admin.email.errors.host_invalid')
  .regex(/^[A-Za-z0-9.-]+$|^\[[0-9A-Fa-f:.]+\]$/, 'admin.email.errors.host_invalid');

/**
 * PUT /api/admin/settings/email (elevated). `password`: a string replaces it, null removes it,
 * absent keeps the saved one. Saving with `enabled: false` keeps the values but turns email off.
 */
export const emailSettingsRequest = z.strictObject({
  enabled: z.boolean(),
  host: hostSchema,
  port: z.int('admin.email.errors.port_invalid').min(1, 'admin.email.errors.port_invalid').max(65535),
  security: z.enum(SMTP_SECURITY),
  username: z
    .string()
    .trim()
    .max(254)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  password: z.string().min(1).max(512).nullable().optional(),
  fromAddress: emailSchema,
  fromName: z.string().trim().min(1).max(80).default('Spuntino'),
});
export type EmailSettingsRequest = z.input<typeof emailSettingsRequest>;

/** POST /api/admin/settings/email/test (elevated): sends a test email with the saved settings. */
export const emailTestRequest = z.strictObject({ to: emailSchema });
export type EmailTestRequest = z.input<typeof emailTestRequest>;

/** GET /api/admin/settings/email; null fields while never configured. */
export interface EmailSettingsDto {
  enabled: boolean;
  /** enabled, with host and sender set: links and "password dimenticata" work. */
  configured: boolean;
  host: string | null;
  port: number;
  security: SmtpSecurity;
  username: string | null;
  passwordSet: boolean;
  fromAddress: string | null;
  fromName: string;
  updatedAt: string | null;
}

/** POST /api/admin/settings/email/test → 200 { ok: true } or 422 { code: 'email.send_failed', detail } */
export interface EmailTestResponse {
  ok: true;
}
