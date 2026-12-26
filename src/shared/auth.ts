/**
 * Authentication contracts shared by client and server (schemas + response types).
 * Only `zod` here: no server or browser code. Error messages are i18n keys (auth.errors.*).
 */
import type { StoredPreferences } from './preferences';
import { z } from 'zod';
import type { AvatarDto } from './profile';

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;
export const TOTP_DIGITS = 6;
export const RECOVERY_CODE_COUNT = 10;
/** With this many unused recovery codes or fewer, the security page warns. */
export const RECOVERY_CODES_LOW = 3;
/** A temporary password (set by an admin or the CLI) stops working after this many days. */
export const TEMPORARY_PASSWORD_DAYS = 7;
/** 10 chars from an unambiguous base32 alphabet, shown as XXXXX-XXXXX. */
export const RECOVERY_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

/** Login names: NFKC + lowercase before validation, 3-32 of [a-z0-9._-]. */
export function normalizeUsername(raw: string): string {
  return raw.normalize('NFKC').trim().toLowerCase();
}
export const usernameSchema = z
  .string()
  .transform(normalizeUsername)
  .pipe(z.string().regex(/^[a-z0-9._-]{3,32}$/, 'auth.errors.username_format'));

/** Length counted in code points after NFKC; no truncation, no composition rules, spaces allowed. */
export function passwordLength(pw: string): number {
  return [...pw.normalize('NFKC')].length;
}
export const newPasswordSchema = z
  .string()
  .refine((pw) => passwordLength(pw) >= PASSWORD_MIN, 'auth.errors.password_too_short')
  .refine((pw) => passwordLength(pw) <= PASSWORD_MAX, 'auth.errors.password_too_long');
/** Existing passwords are only bounded (to cap hashing cost), never re-validated against the policy. */
const currentPasswordSchema = z
  .string()
  .min(1, 'auth.errors.required')
  .max(PASSWORD_MAX * 4);

export const totpCodeSchema = z
  .string()
  .transform((v) => v.replace(/\s+/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'auth.errors.totp_format'));
export const recoveryCodeSchema = z
  .string()
  .transform((v) => v.toUpperCase().replace(/[\s-]+/g, ''))
  .pipe(z.string().regex(/^[A-Z0-9]{10}$/, 'auth.errors.recovery_format'));

// ─── Requests ───────────────────────────────────────────────────────────────
/** Email addresses: NFKC, trimmed, lowercase; at most 254 characters. */
export const EMAIL_MAX = 254;
export function normalizeEmail(raw: string): string {
  return raw.normalize('NFKC').trim().toLowerCase();
}
export const emailSchema = z
  .string()
  .transform(normalizeEmail)
  .pipe(z.email('auth.errors.email_format').max(EMAIL_MAX, 'auth.errors.email_format'));
/** What the login and "password dimenticata" forms accept: a username, or an email when it contains "@". */
export const identifierSchema = z.string().trim().min(1, 'auth.errors.required').max(EMAIL_MAX);
export const isEmailIdentifier = (identifier: string): boolean => identifier.includes('@');

export const loginRequest = z.strictObject({ identifier: identifierSchema, password: currentPasswordSchema });
/** Second step of login: exactly one of code / recoveryCode. */
export const twoFactorRequest = z.union([
  z.strictObject({ code: totpCodeSchema }),
  z.strictObject({ recoveryCode: recoveryCodeSchema }),
]);
export const changePasswordRequest = z.strictObject({
  currentPassword: currentPasswordSchema,
  newPassword: newPasswordSchema,
});
/** Re-authentication for sensitive actions: password, plus a TOTP or a recovery code (not both) when 2FA is on. */
export const reauthRequest = z
  .strictObject({
    password: currentPasswordSchema,
    code: totpCodeSchema.optional(),
    recoveryCode: recoveryCodeSchema.optional(),
  })
  .refine((body) => body.code === undefined || body.recoveryCode === undefined, {
    path: ['recoveryCode'],
    message: 'auth.errors.invalid',
  });
export const confirmTotpRequest = z.strictObject({ code: totpCodeSchema });
/** Interface language saved on the account (applies on every device). */
export const ACCOUNT_LOCALES = ['it', 'en'] as const;
export type AccountLocale = (typeof ACCOUNT_LOCALES)[number];
export const localeRequest = z.strictObject({ locale: z.enum(ACCOUNT_LOCALES) });

/**
 * POST /api/auth/email: the add_email step and the profile. With SMTP configured the address waits as
 * pendingEmail until its link is opened; without SMTP it is saved at once, unverified. Past the first access
 * (an email already set, or one still pending) the session must be elevated (re-authentication).
 */
export const addEmailRequest = z.strictObject({ email: emailSchema });
/** POST /api/auth/forgot-password (public): always 200, same body, whether or not the account exists. */
export const forgotPasswordRequest = z.strictObject({ identifier: identifierSchema });
/** Tokens travel in the request body (the link carries them in the URL hash, never in a path or query). */
export const emailTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/, 'auth.errors.token_invalid');
/** POST /api/auth/reset-password (public): sets the password, signs out everywhere; 2FA is still asked at login. */
export const resetPasswordRequest = z.strictObject({ token: emailTokenSchema, newPassword: newPasswordSchema });
/** POST /api/auth/verify-email (public): confirms the pending address. */
export const verifyEmailRequest = z.strictObject({ token: emailTokenSchema });

export type LoginRequest = z.input<typeof loginRequest>;
export type TwoFactorRequest = z.input<typeof twoFactorRequest>;
export type ChangePasswordRequest = z.input<typeof changePasswordRequest>;
export type ReauthRequest = z.input<typeof reauthRequest>;
export type AddEmailRequest = z.input<typeof addEmailRequest>;
export type ForgotPasswordRequest = z.input<typeof forgotPasswordRequest>;
export type ResetPasswordRequest = z.input<typeof resetPasswordRequest>;
export type VerifyEmailRequest = z.input<typeof verifyEmailRequest>;

/** Lifetimes of the links sent by email. */
export const VERIFY_EMAIL_TTL_HOURS = 24;
export const RESET_PASSWORD_TTL_MINUTES = 30;
/** Client pages opened from the emails; the token follows in the hash: /reimposta-password#token=… */
export const RESET_PASSWORD_PATH = '/reimposta-password';
export const VERIFY_EMAIL_PATH = '/conferma-email';

// ─── Responses ──────────────────────────────────────────────────────────────
/**
 * What the signed-in client must do next. The server enforces it: until it is 'done',
 * every other authenticated route answers 403 { code: 'auth.step_required' }.
 */
export type AuthStep = 'totp' | 'change_password' | 'add_email' | 'setup_2fa' | 'done';

export interface Me {
  id: string;
  username: string;
  role: 'user' | 'admin';
  twoFactorEnabled: boolean;
  /** Unused recovery codes; only when 2FA is on. */
  recoveryCodesLeft?: number;
  /** Show the "enable 2FA" reminder now (users without 2FA, at most once every 7 days). */
  show2faReminder: boolean;
  /** Re-authentication still valid until (ISO), or null. */
  elevatedUntil: string | null;
  /** Saved interface language; null = never chosen (first access asks for it). */
  locale: AccountLocale | null;
  /** Appearance and lists, shared by the devices of the account; null = never saved. */
  preferences?: StoredPreferences | null;
  step: AuthStep;
  /** Optional profile name, shown instead of the username when set. */
  displayName: string | null;
  avatar: AvatarDto;
  /** Confirmed (or, without SMTP, saved) address; null until one is set. */
  email: string | null;
  emailVerified: boolean;
  /** New address waiting for its confirmation link (the old one keeps working meanwhile). */
  pendingEmail: string | null;
  /** SMTP is configured: confirmation links and "password dimenticata" work. */
  emailEnabled: boolean;
}

/** GET /api/auth/config (public): what the sign-in page may offer before anyone is signed in. */
export interface PublicAuthConfig {
  /** Show "Password dimenticata?" with the email link (SMTP configured). */
  passwordResetByEmail: boolean;
}

/** POST /api/auth/email and POST /api/auth/email/resend */
export interface AddEmailResponse {
  /** 'sent': a link went to the address (pendingEmail); 'saved': no SMTP, the address is saved unverified. */
  outcome: 'sent' | 'saved';
  me: Me;
}

/** POST /api/auth/login, POST /api/auth/2fa, POST /api/auth/password → the session state. */
export interface AuthStateResponse {
  step: AuthStep;
  /** Present once the password step is passed. */
  me?: Me;
}

/** POST /api/auth/2fa/setup */
export interface TotpSetupResponse {
  /** otpauth:// URI (issuer "Spuntino", label username). */
  otpauthUri: string;
  /** QR code of the URI as an SVG string, rendered as an <img src="data:image/svg+xml,..."> by the client. */
  qrSvg: string;
  /** Base32 secret grouped by 4, for manual entry. */
  secret: string;
}

/** POST /api/auth/2fa/confirm and POST /api/auth/2fa/recovery-codes: codes shown ONCE. */
export interface RecoveryCodesResponse {
  recoveryCodes: string[];
}

/** GET /api/auth/sessions */
export interface SessionInfo {
  id: string;
  current: boolean;
  createdAt: string;
  lastSeenAt: string;
  userAgent: string | null;
  ipPrefix: string | null;
}
export interface SessionsResponse {
  sessions: SessionInfo[];
}
