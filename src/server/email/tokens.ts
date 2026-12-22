import { and, eq, isNull, lt, or } from 'drizzle-orm';
import { RESET_PASSWORD_TTL_MINUTES, VERIFY_EMAIL_TTL_HOURS } from '../../shared/auth';
import { hashToken, newToken } from '../auth/sessions';
import type { Database } from '../db/client';
import { emailTokens, type EmailTokenKind } from '../db/schema';

export const TOKEN_TTL_MS: Record<EmailTokenKind, number> = {
  verify_email: VERIFY_EMAIL_TTL_HOURS * 60 * 60_000,
  reset_password: RESET_PASSWORD_TTL_MINUTES * 60_000,
};
/** Used and expired links are kept one more day, then purged. */
export const TOKEN_RETENTION_MS = 24 * 60 * 60_000;

/** Kills every unused link of one kind for a user. */
export async function invalidateTokens(
  db: Pick<Database, 'update'>,
  userId: string,
  kind: EmailTokenKind,
  now: Date,
): Promise<void> {
  await db
    .update(emailTokens)
    .set({ usedAt: now })
    .where(and(eq(emailTokens.userId, userId), eq(emailTokens.kind, kind), isNull(emailTokens.usedAt)));
}

/** A new link of a kind replaces the previous unused ones. The database only sees the token's SHA-256. */
export async function issueToken(
  db: Database,
  t: { userId: string; kind: EmailTokenKind; email: string; now: Date },
): Promise<string> {
  const token = newToken();
  await db.transaction(async (tx) => {
    await invalidateTokens(tx, t.userId, t.kind, t.now);
    await tx.insert(emailTokens).values({
      userId: t.userId,
      kind: t.kind,
      tokenHash: hashToken(token),
      email: t.email,
      createdAt: t.now,
      expiresAt: new Date(t.now.getTime() + TOKEN_TTL_MS[t.kind]),
    });
  });
  return token;
}

export type TokenLookup =
  { ok: true; row: typeof emailTokens.$inferSelect } | { ok: false; code: 'auth.token_invalid' | 'auth.token_expired' };

/** Reads a link without consuming it. Used (or superseded) links are invalid, whatever their age. */
export async function findToken(db: Database, token: string, kind: EmailTokenKind, now: Date): Promise<TokenLookup> {
  const [row] = await db
    .select()
    .from(emailTokens)
    .where(and(eq(emailTokens.tokenHash, hashToken(token)), eq(emailTokens.kind, kind)));
  if (!row || row.usedAt) return { ok: false, code: 'auth.token_invalid' };
  if (row.expiresAt <= now) return { ok: false, code: 'auth.token_expired' };
  return { ok: true, row };
}

/** Marks a link as used; false when another request got there first. */
export async function consumeToken(db: Pick<Database, 'update'>, id: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(emailTokens)
    .set({ usedAt: now })
    .where(and(eq(emailTokens.id, id), isNull(emailTokens.usedAt)))
    .returning({ id: emailTokens.id });
  return rows.length === 1;
}

export async function purgeEmailTokens(db: Database, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - TOKEN_RETENTION_MS);
  const rows = await db
    .delete(emailTokens)
    .where(or(lt(emailTokens.usedAt, cutoff), lt(emailTokens.expiresAt, cutoff)))
    .returning({ id: emailTokens.id });
  return rows.length;
}
