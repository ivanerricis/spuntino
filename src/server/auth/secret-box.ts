import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const IV_LEN = 12;
const TAG_LEN = 16;

/** AES-256-GCM at rest: iv(12) ‖ ciphertext ‖ tag(16). The key is APP_SECRET_KEY (base64, 32 bytes). */
export function keyFromBase64(b64: string): Buffer {
  const key = Buffer.from(b64, 'base64');
  if (key.length !== 32) throw new Error('APP_SECRET_KEY must decode to 32 bytes');
  return key;
}

export function encrypt(key: Buffer, plaintext: string): Buffer {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]);
}

/** Throws when the data was tampered with or the key is wrong. */
export function decrypt(key: Buffer, box: Buffer): string {
  if (box.length < IV_LEN + TAG_LEN) throw new Error('secret box too short');
  const decipher = createDecipheriv('aes-256-gcm', key, box.subarray(0, IV_LEN));
  decipher.setAuthTag(box.subarray(box.length - TAG_LEN));
  const body = box.subarray(IV_LEN, box.length - TAG_LEN);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}
