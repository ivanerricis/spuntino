import { describe, expect, it } from 'vitest';
import { RECOVERY_CODE_ALPHABET, recoveryCodeSchema } from '@shared/auth';
import { formatRecoveryCode, generateRecoveryCode } from './recovery-codes';

describe('recovery codes', () => {
  it('are 10 chars from the contract alphabet, shown as XXXXX-XXXXX', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateRecoveryCode();
      expect(code).toHaveLength(10);
      expect([...code].every((ch) => RECOVERY_CODE_ALPHABET.includes(ch))).toBe(true);
      expect(formatRecoveryCode(code)).toMatch(/^[A-Z0-9]{5}-[A-Z0-9]{5}$/);
      expect(recoveryCodeSchema.parse(formatRecoveryCode(code).toLowerCase())).toBe(code);
    }
  });
  it('are not repeated', () => {
    expect(new Set(Array.from({ length: 200 }, generateRecoveryCode)).size).toBe(200);
  });
});
