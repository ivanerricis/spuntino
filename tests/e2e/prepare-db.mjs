// Runs before the e2e server starts (the server migrates at startup, so the database must exist).
import process from 'node:process';
import { URL } from 'node:url';
import postgres from 'postgres';

const target = new URL(process.env.DATABASE_URL);
const name = target.pathname.slice(1);
if (!name.endsWith('_e2e')) throw new Error(`Refusing to prepare "${name}": name must end in _e2e`);
const admin = postgres(process.env.TEST_DATABASE_URL, { max: 1, onnotice: () => {} });
try {
  const exists = await admin`select 1 from pg_database where datname = ${name}`;
  if (exists.length === 0) await admin.unsafe(`CREATE DATABASE "${name}"`);
} finally {
  await admin.end();
}
