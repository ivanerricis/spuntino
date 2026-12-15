import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, keyFromBase64 } from './secret-box';

const key = randomBytes(32);

describe('secret box (AES-256-GCM)', () => {
  it('round-trips and uses iv(12) + ciphertext + tag(16)', () => {
    const box = encrypt(key, 'JBSWY3DPEHPK3PXP');
    expect(box.length).toBe(12 + 16 + 16);
    expect(decrypt(key, box)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('uses a fresh IV every time', () => {
    expect(encrypt(key, 'x').equals(encrypt(key, 'x'))).toBe(false);
  });

  it('throws when the ciphertext, the tag or the IV is tampered with', () => {
    for (const index of [0, 13, encrypt(key, 'abc').length - 1]) {
      const box = encrypt(key, 'abc');
      box[index] = box[index]! ^ 1;
      expect(() => decrypt(key, box)).toThrow();
    }
  });

  it('throws with the wrong key or a truncated box', () => {
    expect(() => decrypt(randomBytes(32), encrypt(key, 'abc'))).toThrow();
    expect(() => decrypt(key, Buffer.alloc(10))).toThrow();
  });

  it('requires a 32-byte key', () => {
    expect(keyFromBase64(key.toString('base64')).equals(key)).toBe(true);
    expect(() => keyFromBase64(randomBytes(16).toString('base64'))).toThrow();
  });
});
