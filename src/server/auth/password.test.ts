import { describe, expect, it, vi } from 'vitest';
import { hash } from '@node-rs/argon2';
import { passwordLength } from '@shared/auth';
import { isPwned, type FetchLike } from './hibp';
import { ARGON2_PARAMS, hashPassword, needsRehash, verifyDummy, verifyPassword } from './password';
import { checkPasswordPolicy } from './password-policy';

describe('password hashing', () => {
  it('uses Argon2id with the configured parameters and verifies', async () => {
    const h = await hashPassword('correct pass phrase 42');
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(needsRehash(h)).toBe(false);
    expect(await verifyPassword(h, 'correct pass phrase 42')).toBe(true);
    expect(await verifyPassword(h, 'correct pass phrase 43')).toBe(false);
  });

  it('does not truncate: a 128-char password differing only in the last char fails', async () => {
    const base = 'a'.repeat(127);
    const h = await hashPassword(`${base}b`);
    expect(await verifyPassword(h, `${base}b`)).toBe(true);
    expect(await verifyPassword(h, `${base}c`)).toBe(false);
  });

  it('normalizes with NFKC (composed and decomposed forms are the same password)', async () => {
    const h = await hashPassword('café e latte 123');
    expect(await verifyPassword(h, 'café e latte 123')).toBe(true);
    expect(await verifyPassword(await hashPassword('ＡＢＣ pass 12345'), 'ABC pass 12345')).toBe(true);
  });

  it('counts length in code points, not UTF-16 units', () => {
    expect(passwordLength('😀'.repeat(12))).toBe(12);
  });

  it('asks for a rehash when parameters or algorithm differ, or the hash is garbage', async () => {
    const weaker = await hash('x', { memoryCost: 8192, timeCost: 1, parallelism: 1 });
    expect(needsRehash(weaker)).toBe(true);
    expect(needsRehash('not-a-hash')).toBe(true);
    expect(ARGON2_PARAMS.memoryCost).toBe(19456);
  });

  it('handles malformed hashes and the dummy verification without throwing', async () => {
    expect(await verifyPassword('garbage', 'x')).toBe(false);
    await expect(verifyDummy('whatever')).resolves.toBeUndefined();
  });

  it('runs many hashes concurrently (semaphore queues them)', async () => {
    const out = await Promise.all(Array.from({ length: 5 }, (_, i) => hashPassword(`pw-${i}-xxxxxxxx`)));
    expect(new Set(out).size).toBe(5);
  });
});

describe('password policy', () => {
  const strong = 'vQ7#mZk2-pL9x!wRt';
  const base = { hibpFetch: null, username: 'mario.rossi' };

  it('accepts a strong password', async () => {
    expect(await checkPasswordPolicy({ ...base, password: strong })).toBeNull();
  });
  it.each(['password1234', 'qwertyuiop12', 'aaaaaaaaaaaa', 'mario123456!'])('rejects weak "%s"', async (password) => {
    expect(await checkPasswordPolicy({ ...base, password })).toBe('auth.errors.password_weak');
  });
  it('rejects a password containing the username, case- and NFKC-insensitively', async () => {
    expect(await checkPasswordPolicy({ ...base, password: `xK9-${strong}-MARIO.rossi` })).toBe(
      'auth.errors.password_contains_username',
    );
    expect(await checkPasswordPolicy({ ...base, username: 'abc', password: `${strong}ＡＢＣ` })).toBe(
      'auth.errors.password_contains_username',
    );
  });
  it('rejects the current password', async () => {
    expect(await checkPasswordPolicy({ ...base, password: strong, currentPassword: strong })).toBe(
      'auth.errors.password_same',
    );
  });
  it('rejects pwned passwords through the injected fetch', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (url) => {
      expect(url).toMatch(/\/range\/[0-9A-F]{5}$/);
      return { ok: true, text: async () => 'ABCDEF:0\nFFFFF:3' };
    });
    expect(await checkPasswordPolicy({ ...base, password: strong, hibpFetch: fetchImpl })).toBeNull();
    const { createHash } = await import('node:crypto');
    const sha = createHash('sha1').update(strong).digest('hex').toUpperCase();
    const hit: FetchLike = async () => ({ ok: true, text: async () => `${sha.slice(5)}:12\r\nZZZ:1` });
    expect(await checkPasswordPolicy({ ...base, password: strong, hibpFetch: hit })).toBe('auth.errors.password_pwned');
  });
  it('fails open when HIBP is unreachable', async () => {
    const down: FetchLike = async () => {
      throw new Error('offline');
    };
    expect(await isPwned(strong, down)).toBe(false);
    const bad: FetchLike = async () => ({ ok: false, text: async () => '' });
    expect(await isPwned(strong, bad)).toBe(false);
  });
});
