import { randomInt } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { RECOVERY_CODE_ALPHABET, TEMPORARY_PASSWORD_DAYS, usernameSchema } from '@shared/auth';
import { audit } from '../audit/audit';
import type { Database } from '../db/client';
import { users } from '../db/schema';
import { invalidateTokens } from '../email/tokens';
import { hashPassword } from './password';
import { deleteAllSessions } from './sessions';
import { keys, resetKey } from './throttle';

export class UserCommandError extends Error {
  constructor(readonly reason: 'invalid_username' | 'exists' | 'not_found') {
    super(reason);
  }
}

const TEMP_ALPHABET = RECOVERY_CODE_ALPHABET.toLowerCase();

/** 4 groups of 5 from an unambiguous alphabet (about 98 bits), e.g. "k3m9p-x2t7w-...". */
export function generateTemporaryPassword(): string {
  const group = () => Array.from({ length: 5 }, () => TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)]).join('');
  return [group(), group(), group(), group()].join('-');
}

/** When a temporary password created at `now` stops working. */
export const temporaryPasswordExpiry = (now: Date): Date =>
  new Date(now.getTime() + TEMPORARY_PASSWORD_DAYS * 24 * 60 * 60 * 1000);

/** `spuntino admin create`: first login forces a password change, then 2FA setup. */
export async function createAdmin(db: Database, rawUsername: string, now: Date = new Date()) {
  const parsed = usernameSchema.safeParse(rawUsername);
  if (!parsed.success) throw new UserCommandError('invalid_username');
  const username = parsed.data;
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.username, username));
  if (existing) throw new UserCommandError('exists');
  const temporaryPassword = generateTemporaryPassword();
  const [row] = await db
    .insert(users)
    .values({
      username,
      passwordHash: await hashPassword(temporaryPassword),
      role: 'admin',
      mustChangePassword: true,
      temporaryPasswordExpiresAt: temporaryPasswordExpiry(now),
      mustSetup2fa: true,
    })
    .onConflictDoNothing()
    .returning({ id: users.id });
  if (!row) throw new UserCommandError('exists');
  await audit(db, {
    actorId: null,
    action: 'user.create',
    targetType: 'user',
    targetId: row.id,
    metadata: { via: 'cli', role: 'admin' },
    at: now,
  });
  return { id: row.id, username, temporaryPassword };
}

/** `spuntino admin reset-password`: new temporary password, all sessions revoked, login lock cleared. */
export async function resetPassword(db: Database, rawUsername: string, now: Date = new Date()) {
  const username = usernameSchema.safeParse(rawUsername);
  if (!username.success) throw new UserCommandError('invalid_username');
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.username, username.data));
  if (!user) throw new UserCommandError('not_found');
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({
        passwordHash,
        mustChangePassword: true,
        temporaryPasswordExpiresAt: temporaryPasswordExpiry(now),
        passwordChangedAt: now,
        pendingEmail: null,
      })
      .where(eq(users.id, user.id));
    await deleteAllSessions(tx, user.id);
    await invalidateTokens(tx, user.id, 'reset_password', now);
    await invalidateTokens(tx, user.id, 'verify_email', now);
  });
  await resetKey(db, keys.loginUser(user.id));
  await audit(db, {
    actorId: null,
    action: 'auth.password_reset',
    targetType: 'user',
    targetId: user.id,
    metadata: { via: 'cli' },
    at: now,
  });
  return { id: user.id, username: username.data, temporaryPassword };
}
