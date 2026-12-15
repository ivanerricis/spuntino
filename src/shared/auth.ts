/**
 * Authentication contracts shared by client and server (schemas + response types).
 * Only `zod` here: no server or browser code. Error messages are i18n keys (auth.errors.*).
 */
import { z } from 'zod';
import type { AvatarDto } from './profile';

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;
export const TOTP_DIGITS = 6;
export const RECOVERY_CODE_COUNT = 10;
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
export const loginRequest = z.strictObject({ username: z.string().min(1).max(64), password: currentPasswordSchema });
/** Second step of login: exactly one of code / recoveryCode. */
export const twoFactorRequest = z.union([
  z.strictObject({ code: totpCodeSchema }),
  z.strictObject({ recoveryCode: recoveryCodeSchema }),
]);
export const changePasswordRequest = z.strictObject({
  currentPassword: currentPasswordSchema,
  newPassword: newPasswordSchema,
});
/** Re-authentication for sensitive actions: password, plus a TOTP code when 2FA is on. */
export const reauthRequest = z.strictObject({ password: currentPasswordSchema, code: totpCodeSchema.optional() });
export const confirmTotpRequest = z.strictObject({ code: totpCodeSchema });
/** Interface language saved on the account (applies on every device). */
export const ACCOUNT_LOCALES = ['it', 'en'] as const;
export type AccountLocale = (typeof ACCOUNT_LOCALES)[number];
export const localeRequest = z.strictObject({ locale: z.enum(ACCOUNT_LOCALES) });

export type LoginRequest = z.input<typeof loginRequest>;
export type TwoFactorRequest = z.input<typeof twoFactorRequest>;
export type ChangePasswordRequest = z.input<typeof changePasswordRequest>;
export type ReauthRequest = z.input<typeof reauthRequest>;
export type ConfirmTotpRequest = z.input<typeof confirmTotpRequest>;
export type LocaleRequest = z.input<typeof localeRequest>;

// ─── Responses ──────────────────────────────────────────────────────────────
/**
 * What the signed-in client must do next. The server enforces it: until it is 'done',
 * every other authenticated route answers 403 { code: 'auth.step_required' }.
 */
export type AuthStep = 'totp' | 'change_password' | 'setup_2fa' | 'done';

export interface Me {
  id: string;
  username: string;
  role: 'user' | 'admin';
  twoFactorEnabled: boolean;
  /** Show the "enable 2FA" reminder now (users without 2FA, at most once every 7 days). */
  show2faReminder: boolean;
  /** Re-authentication still valid until (ISO), or null. */
  elevatedUntil: string | null;
  /** Saved interface language; null = never chosen (first access asks for it). */
  locale: AccountLocale | null;
  step: AuthStep;
  /** Optional profile name, shown instead of the username when set. */
  displayName: string | null;
  avatar: AvatarDto;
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
