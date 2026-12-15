import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import * as common from '@zxcvbn-ts/language-common';
import * as en from '@zxcvbn-ts/language-en';
import * as it from '@zxcvbn-ts/language-it';
import type { Logger } from 'pino';
import { isPwned, type FetchLike } from './hibp';

export type PasswordProblem =
  | 'auth.errors.password_weak'
  | 'auth.errors.password_contains_username'
  | 'auth.errors.password_pwned'
  | 'auth.errors.password_same';

let factory: ZxcvbnFactory | undefined;
function zxcvbn(): ZxcvbnFactory {
  factory ??= new ZxcvbnFactory({
    translations: en.translations,
    graphs: common.adjacencyGraphs,
    dictionary: { ...common.dictionary, ...en.dictionary, ...it.dictionary },
  });
  return factory;
}

const fold = (s: string) => s.normalize('NFKC').toLowerCase();

export interface PolicyInput {
  password: string;
  username: string;
  /** Plain current password, when changing it. */
  currentPassword?: string;
  /** Null when HIBP is disabled. */
  hibpFetch: FetchLike | null;
  logger?: Logger;
}

/** Length is checked by the shared contract schema; this covers the rest. Returns an i18n key or null. */
export async function checkPasswordPolicy(input: PolicyInput): Promise<PasswordProblem | null> {
  const { password, username } = input;
  if (fold(password).includes(fold(username))) return 'auth.errors.password_contains_username';
  if (input.currentPassword !== undefined && password.normalize('NFKC') === input.currentPassword.normalize('NFKC')) {
    return 'auth.errors.password_same';
  }
  if (zxcvbn().check(password, [username]).score < 3) return 'auth.errors.password_weak';
  if (input.hibpFetch && (await isPwned(password, input.hibpFetch, input.logger))) return 'auth.errors.password_pwned';
  return null;
}
