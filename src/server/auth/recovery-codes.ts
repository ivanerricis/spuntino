import { randomInt } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { RECOVERY_CODE_ALPHABET, RECOVERY_CODE_COUNT } from '@shared/auth';
import type { Database } from '../db/client';
import { recoveryCodes } from '../db/schema';
import { hashPassword, verifyPassword } from './password';

export function generateRecoveryCode(): string {
  let code = '';
  for (let i = 0; i < 10; i++) code += RECOVERY_CODE_ALPHABET[randomInt(RECOVERY_CODE_ALPHABET.length)];
  return code;
}

export const formatRecoveryCode = (code: string): string => `${code.slice(0, 5)}-${code.slice(5)}`;

/**
 * Codes are random (about 49 bits) and hashed with Argon2id like passwords, as docs/schema-db.md says:
 * the hashes stay useless even if the database leaks together with APP_SECRET_KEY, and rotating the key
 * does not invalidate them. Cost: verifying scans up to 10 hashes, acceptable behind the 2FA rate limit.
 */
export async function replaceRecoveryCodes(db: Database, userId: string): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
  const hashes = await Promise.all(codes.map((c) => hashPassword(c)));
  await db.transaction(async (tx) => {
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
    await tx.insert(recoveryCodes).values(hashes.map((codeHash) => ({ userId, codeHash })));
  });
  return codes.map(formatRecoveryCode);
}

/** Consumes a code (already normalized to 10 uppercase chars). Atomic: a code works exactly once. */
export async function consumeRecoveryCode(db: Database, userId: string, code: string, now: Date): Promise<boolean> {
  const rows = await db
    .select()
    .from(recoveryCodes)
    .where(and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt)));
  for (const row of rows) {
    if (!(await verifyPassword(row.codeHash, code))) continue;
    const used = await db
      .update(recoveryCodes)
      .set({ usedAt: now })
      .where(and(eq(recoveryCodes.id, row.id), isNull(recoveryCodes.usedAt)))
      .returning({ id: recoveryCodes.id });
    return used.length === 1;
  }
  return false;
}
