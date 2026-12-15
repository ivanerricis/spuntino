import { describe, expect, it } from 'vitest';
import { base32Encode } from './base32';
import { generateTotpSecret, hotp, otpauthUri, totpCode, totpStep, verifyTotp } from './totp';

const RFC_SECRET = Buffer.from('12345678901234567890');

describe('TOTP (RFC 6238, SHA-1)', () => {
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('matches the RFC test vector at t=%i', (t, expected) => {
    expect(hotp(RFC_SECRET, totpStep(new Date(t * 1000)), 8)).toBe(expected);
  });

  it('produces 6-digit codes by default (last 6 of the 8-digit vector)', () => {
    expect(totpCode(RFC_SECRET, new Date(59_000))).toBe('287082');
  });

  const at = new Date(1_700_000_000_000);
  const step = totpStep(at);

  it('accepts the current step and ±1, refuses ±2', () => {
    for (const d of [-1, 0, 1]) expect(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step + d), at, null)).toBe(step + d);
    for (const d of [-2, 2]) expect(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step + d), at, null)).toBeNull();
  });

  it('rejects wrong codes', () => {
    const good = totpCode(RFC_SECRET, at);
    const bad = good === '000000' ? '000001' : '000000';
    expect(verifyTotp(RFC_SECRET, bad, at, null)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '12345', at, null)).toBeNull();
  });

  it('refuses replay: a step <= last used step', () => {
    const code = totpCode(RFC_SECRET, at);
    expect(verifyTotp(RFC_SECRET, code, at, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code, at, step + 1)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code, at, step - 1)).toBe(step);
  });

  it('builds an otpauth URI without any domain', () => {
    const secret = generateTotpSecret();
    expect(secret).toHaveLength(20);
    const uri = otpauthUri(secret, 'mario.rossi');
    expect(uri).toContain('otpauth://totp/Spuntino%3Amario.rossi?');
    expect(uri).toContain(`secret=${base32Encode(secret)}`);
    expect(uri).toContain('issuer=Spuntino');
    expect(uri).not.toContain('image=');
  });

  it('adds the app logo only for an https URL', () => {
    const secret = generateTotpSecret();
    const https = new URL(
      otpauthUri(secret, 'mario', 'https://luoghi.example/icon-512.png').replace('otpauth:', 'http:'),
    );
    expect(https.searchParams.get('image')).toBe('https://luoghi.example/icon-512.png');
    expect(https.searchParams.get('issuer')).toBe('Spuntino');
    expect(otpauthUri(secret, 'mario', 'http://luoghi.example/icon-512.png')).not.toContain('image=');
  });
});
