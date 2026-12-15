import { PASSWORD_MAX, PASSWORD_MIN, passwordLength } from '@shared/auth';

const fold = (s: string) => s.normalize('NFKC').toLowerCase();

/** Rules the browser can check while typing (the same ones the server applies). */
export function passwordRules(pw: string, username: string, current?: string) {
  const length = passwordLength(pw);
  return {
    length,
    longEnough: length >= PASSWORD_MIN && length <= PASSWORD_MAX,
    noUsername: pw.length > 0 && (username === '' || !fold(pw).includes(fold(username))),
    differs: current === undefined || (pw.length > 0 && pw.normalize('NFKC') !== current.normalize('NFKC')),
  };
}
