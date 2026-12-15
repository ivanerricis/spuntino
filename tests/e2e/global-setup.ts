import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { request } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { hashPassword } from '../../src/server/auth/password';
import { createDatabase } from '../../src/server/db/client';
import { uuidv7 } from '../../src/server/db/ids';
import { users } from '../../src/server/db/schema';
import { E2E_BASE_URL, E2E_PASSWORD, E2E_USER, STORAGE_STATE, e2eDatabaseUrl } from './e2e-env';

/** Fresh e2e database state: one ordinary user (no 2FA, no pending steps), signed in once for all tests. */
export default async function globalSetup() {
  // The web server already created and migrated the database (prepare-db.mjs + startup migrations).
  const url = e2eDatabaseUrl();
  const { db, close } = createDatabase(url, { max: 1 });
  try {
    await db.delete(users).where(eq(users.username, E2E_USER)); // sessions and prefs go with it (cascade)
    await db.insert(users).values({
      id: uuidv7(),
      username: E2E_USER,
      passwordHash: await hashPassword(E2E_PASSWORD),
      role: 'user',
      mustChangePassword: false,
      mustSetup2fa: false,
    });
  } finally {
    await close();
  }

  const ctx = await request.newContext({ baseURL: E2E_BASE_URL, extraHTTPHeaders: { Origin: E2E_BASE_URL } });
  const res = await ctx.post('/api/auth/login', { data: { username: E2E_USER, password: E2E_PASSWORD } });
  if (!res.ok()) throw new Error(`e2e login failed: ${res.status()} ${await res.text()}`);
  mkdirSync(dirname(STORAGE_STATE), { recursive: true });
  await ctx.storageState({ path: STORAGE_STATE });
  await ctx.dispose();
}
