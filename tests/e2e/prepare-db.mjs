// Runs before the e2e server starts (the server migrates at startup, so the database must exist). Every run starts
// from an empty database and no photos.
import { rmSync } from 'node:fs';
import process from 'node:process';
import { URL } from 'node:url';
import postgres from 'postgres';

const target = new URL(process.env.DATABASE_URL);
const name = target.pathname.slice(1);
if (!name.endsWith('_e2e')) throw new Error(`Refusing to prepare "${name}": name must end in _e2e`);
const admin = postgres(process.env.TEST_DATABASE_URL, { max: 1, onnotice: () => {} });
try {
  await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.unsafe(`CREATE DATABASE "${name}"`);
} finally {
  await admin.end();
}
const uploads = process.env.UPLOADS_DIR ?? '';
if (!uploads.endsWith('e2e-uploads')) throw new Error(`Refusing to empty "${uploads}"`);
rmSync(uploads, { recursive: true, force: true });
