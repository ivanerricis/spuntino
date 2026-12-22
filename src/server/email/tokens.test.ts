import { describe, expect, it } from 'vitest';
import { RESET_PASSWORD_TTL_MINUTES, VERIFY_EMAIL_TTL_HOURS, emailTokenSchema } from '../../shared/auth';
import { hashToken, newToken } from '../auth/sessions';
import { keys } from '../auth/throttle';
import { TOKEN_TTL_MS } from './tokens';

describe('email link tokens', () => {
  it('are 32 random bytes that fit the request schema, stored only as SHA-256', () => {
    const token = newToken();
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(emailTokenSchema.safeParse(token).success).toBe(true);
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(newToken()).not.toBe(token);
  });

  it('live as long as the shared contract says', () => {
    expect(TOKEN_TTL_MS.verify_email).toBe(VERIFY_EMAIL_TTL_HOURS * 3_600_000);
    expect(TOKEN_TTL_MS.reset_password).toBe(RESET_PASSWORD_TTL_MINUTES * 60_000);
  });

  it('throttle keys stay within the column, however long the identifier', () => {
    const long = `${'a'.repeat(240)}@example.test`;
    for (const key of [keys.loginUnknown(long), keys.forgotIdentifier(long)]) {
      expect(key.length).toBeLessThanOrEqual(200);
      expect(key).not.toContain('example.test');
    }
  });
});
