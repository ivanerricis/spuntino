import { describe, expect, it } from 'vitest';
import { computeStep } from './sessions';

const base = {
  partial: false,
  totpConfirmed: false,
  role: 'admin' as const,
  mustChangePassword: false,
  mustSetup2fa: false,
  hasEmail: false,
};

describe('computeStep', () => {
  it('asks for an email after the password change and before the 2FA setup', () => {
    expect(computeStep({ ...base, mustChangePassword: true })).toBe('change_password');
    expect(computeStep(base)).toBe('add_email');
    expect(computeStep({ ...base, hasEmail: true })).toBe('setup_2fa');
    expect(computeStep({ ...base, hasEmail: true, role: 'user' })).toBe('done');
  });

  it('asks for the TOTP code first', () => {
    expect(computeStep({ ...base, partial: true, totpConfirmed: true })).toBe('totp');
  });
});
