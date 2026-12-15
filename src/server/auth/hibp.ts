import { createHash } from 'node:crypto';
import type { Logger } from 'pino';

export type FetchLike = (
  input: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  text(): Promise<string>;
}>;

/**
 * Have I Been Pwned range API (k-anonymity: only the first 5 hex chars of the SHA-1 leave the server).
 * Fail-open: when the service is unreachable the password is accepted and a warning is logged.
 */
export async function isPwned(password: string, fetchImpl: FetchLike, logger?: Logger): Promise<boolean> {
  const sha1 = createHash('sha1').update(password.normalize('NFKC')).digest('hex').toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);
  try {
    const res = await fetchImpl(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { 'Add-Padding': 'true' },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error('unexpected status');
    for (const line of (await res.text()).split('\n')) {
      const [candidate, count] = line.trim().split(':');
      if (candidate === suffix && Number(count) > 0) return true;
    }
    return false;
  } catch {
    logger?.warn('controllo password compromesse (HIBP) non raggiungibile: password accettata');
    return false;
  }
}
