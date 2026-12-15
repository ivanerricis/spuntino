import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { TOTP_DIGITS } from '@shared/auth';
import { TOTP_ISSUER, TOTP_STEP_SECONDS, TOTP_WINDOW } from './constants';
import { base32Encode } from './base32';

/** RFC 4226 HOTP (HMAC-SHA1, dynamic truncation). */
export function hotp(secret: Buffer, counter: number, digits = TOTP_DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', secret).update(msg).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const bin = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export function totpStep(at: Date): number {
  return Math.floor(at.getTime() / 1000 / TOTP_STEP_SECONDS);
}

export function totpCode(secret: Buffer, at: Date, digits = TOTP_DIGITS): string {
  return hotp(secret, totpStep(at), digits);
}

/**
 * Checks a code against steps now-1..now+1. Returns the matched step, or null when wrong or replayed
 * (a step <= lastUsedStep is refused). All candidates are compared in constant time.
 */
export function verifyTotp(secret: Buffer, code: string, now: Date, lastUsedStep: number | null): number | null {
  const current = totpStep(now);
  const given = Buffer.from(code);
  let matched: number | null = null;
  for (let step = current - TOTP_WINDOW; step <= current + TOTP_WINDOW; step++) {
    const expected = Buffer.from(hotp(secret, step));
    const equal = given.length === expected.length && timingSafeEqual(given, expected);
    if (equal && (lastUsedStep === null || step > lastUsedStep)) matched = step;
  }
  return matched;
}

export function generateTotpSecret(): Buffer {
  return randomBytes(20);
}

/**
 * Issuer "Spuntino" is the name every authenticator shows. `imageUrl` (absolute https URL of the app icon,
 * built from APP_BASE_URL) adds the logo in apps that support the `image` parameter (FreeOTP and others);
 * the rest ignore it and show the name only.
 */
export function otpauthUri(secret: Buffer, username: string, imageUrl?: string): string {
  const label = encodeURIComponent(`${TOTP_ISSUER}:${username}`);
  const params = new URLSearchParams({
    secret: base32Encode(secret),
    issuer: TOTP_ISSUER,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  if (imageUrl?.startsWith('https://')) params.set('image', imageUrl);
  return `otpauth://totp/${label}?${params.toString()}`;
}
