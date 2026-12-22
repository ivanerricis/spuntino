import { describe, expect, it } from 'vitest';
import en from '../../client/i18n/locales/en.json';
import it_ from '../../client/i18n/locales/it.json';
import { AUTH_ERROR_CODES } from '../http/errors';
import { generateTemporaryPassword } from './users';

const FIELD_KEYS = [
  'password_weak',
  'password_contains_username',
  'password_pwned',
  'password_same',
  'username_format',
  'email_format',
  'password_too_short',
  'password_too_long',
  'required',
  'totp_format',
  'recovery_format',
  'invalid',
];

describe('auth error i18n', () => {
  it.each([
    ['it', it_],
    ['en', en],
  ])('%s has a message for every error code and field key', (_name, locale) => {
    const errors = locale.auth.errors as Record<string, string>;
    for (const code of AUTH_ERROR_CODES) expect(errors[code.replace('auth.', '')], code).toBeTruthy();
    for (const key of FIELD_KEYS) expect(errors[key], key).toBeTruthy();
  });
});

describe('temporary passwords', () => {
  it('are 4 groups of 5 unambiguous lowercase chars', () => {
    const pw = generateTemporaryPassword();
    expect(pw).toMatch(/^[a-z2-9]{5}(-[a-z2-9]{5}){3}$/);
    expect(pw).not.toBe(generateTemporaryPassword());
  });
});
