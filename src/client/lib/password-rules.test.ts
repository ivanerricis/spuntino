import { describe, expect, it } from 'vitest';
import { passwordRules } from './password-rules';

describe('passwordRules (same rules as the server)', () => {
  it('counts code points after NFKC, so emoji and accents count once', () => {
    expect(passwordRules('🍕'.repeat(12), 'mario').longEnough).toBe(true);
    expect(passwordRules('é'.repeat(11), 'mario').length).toBe(11);
  });
  it('flags the username in any case', () => {
    expect(passwordRules('ciao MARIO pizzeria', 'mario').noUsername).toBe(false);
    expect(passwordRules('ciao pizzeria buona', 'mario').noUsername).toBe(true);
  });
  it('requires a difference from the current password', () => {
    expect(passwordRules('stessa password lunga', 'x', 'stessa password lunga').differs).toBe(false);
    expect(passwordRules('nuova password lunga', 'x', 'vecchia').differs).toBe(true);
  });
  it('an empty password meets nothing', () => {
    expect(passwordRules('', 'mario', '')).toMatchObject({ longEnough: false, noUsername: false, differs: false });
  });
});
