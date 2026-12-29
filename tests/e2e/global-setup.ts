import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { request } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { base32Encode } from '../../src/server/auth/base32';
import { hashPassword } from '../../src/server/auth/password';
import { encrypt, keyFromBase64 } from '../../src/server/auth/secret-box';
import { totpCode } from '../../src/server/auth/totp';
import { createDatabase } from '../../src/server/db/client';
import { uuidv7 } from '../../src/server/db/ids';
import { authThrottle, emailSettings, lists, sessions, totpCredentials, users } from '../../src/server/db/schema';
import {
  ADMIN_STORAGE_STATE,
  E2E_ADMIN,
  E2E_ADMIN_EMAIL,
  E2E_ADMIN_PASSWORD,
  E2E_BASE_URL,
  E2E_EMAIL,
  E2E_MAIL_FROM,
  E2E_NOEMAIL_PASSWORD,
  E2E_NOEMAIL_USERS,
  E2E_PASSWORD,
  E2E_SECRET_KEY,
  E2E_USER,
  MAILPIT_HOST,
  MAILPIT_SMTP_PORT,
  STORAGE_STATE,
  e2eDatabaseUrl,
} from './e2e-env';

/**
 * Fresh e2e database state, signed in once for all tests: one ordinary user (no 2FA, no pending steps)
 * and one admin with 2FA whose session is already re-authenticated (the admin specs do not type codes).
 */
export default async function globalSetup() {
  // The web server already created and migrated the database (prepare-db.mjs + startup migrations).
  const url = e2eDatabaseUrl();
  const { db, close } = createDatabase(url, { max: 1 });
  try {
    // Failed attempts of earlier runs (all from 127.0.0.1) must not lock this run out.
    await db.delete(authThrottle);
    // Shared lists keep their owner from being deleted: the ones of earlier runs go first.
    await db.delete(lists);
    await db.delete(users).where(eq(users.username, E2E_USER)); // sessions and prefs go with it (cascade)
    await db.insert(users).values({
      id: uuidv7(),
      username: E2E_USER,
      email: E2E_EMAIL,
      emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(E2E_PASSWORD),
      role: 'user',
      mustChangePassword: false,
      mustSetup2fa: false,
    });
    await db.delete(users).where(eq(users.username, E2E_ADMIN));
    const adminId = uuidv7();
    await db.insert(users).values({
      id: adminId,
      username: E2E_ADMIN,
      email: E2E_ADMIN_EMAIL,
      emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(E2E_ADMIN_PASSWORD),
      role: 'admin',
      mustChangePassword: false,
      mustSetup2fa: false,
    });
    for (const username of Object.values(E2E_NOEMAIL_USERS)) {
      await db.delete(users).where(eq(users.username, username));
      await db.insert(users).values({
        id: uuidv7(),
        username,
        passwordHash: await hashPassword(E2E_NOEMAIL_PASSWORD),
        role: 'user',
        mustChangePassword: false,
        mustSetup2fa: false,
      });
    }
    // Email on, through the local Mailpit (no TLS, no credentials).
    const smtp = {
      enabled: true,
      host: MAILPIT_HOST,
      port: MAILPIT_SMTP_PORT,
      security: 'none' as const,
      username: null,
      passwordEnc: null,
      fromAddress: E2E_MAIL_FROM,
      fromName: 'Spuntino',
    };
    await db
      .insert(emailSettings)
      .values({ id: 1, ...smtp })
      .onConflictDoUpdate({ target: emailSettings.id, set: smtp });
    const secret = randomBytes(20);
    await db.insert(totpCredentials).values({
      userId: adminId,
      secretEnc: encrypt(keyFromBase64(E2E_SECRET_KEY), base32Encode(secret)),
      confirmedAt: new Date(),
    });
    await signIn(E2E_USER, E2E_PASSWORD, STORAGE_STATE);
    await signIn(E2E_ADMIN, E2E_ADMIN_PASSWORD, ADMIN_STORAGE_STATE, secret);
    // Sensitive admin actions need a recent re-authentication: grant it for the whole run.
    await db
      .update(sessions)
      .set({ elevatedUntil: new Date(Date.now() + 60 * 60_000) })
      .where(eq(sessions.userId, adminId));
  } finally {
    await close();
  }
}

async function signIn(username: string, password: string, statePath: string, totpSecret?: Buffer) {
  const ctx = await request.newContext({ baseURL: E2E_BASE_URL, extraHTTPHeaders: { Origin: E2E_BASE_URL } });
  const res = await ctx.post('/api/auth/login', { data: { identifier: username, password } });
  if (!res.ok()) throw new Error(`e2e login failed: ${res.status()} ${await res.text()}`);
  if (totpSecret) {
    const code = await ctx.post('/api/auth/2fa', { data: { code: totpCode(totpSecret, new Date()) } });
    if (!code.ok()) throw new Error(`e2e 2FA failed: ${code.status()} ${await code.text()}`);
  }
  mkdirSync(dirname(statePath), { recursive: true });
  const { cookies } = await ctx.storageState();
  // Every test shares the account: with the preferences following it, the theme chosen by one would reach the others.
  const localStorage = [{ name: 'spuntino:prefs-sync', value: JSON.stringify({ off: true }) }];
  writeFileSync(statePath, JSON.stringify({ cookies, origins: [{ origin: E2E_BASE_URL, localStorage }] }));
  await ctx.dispose();
}
