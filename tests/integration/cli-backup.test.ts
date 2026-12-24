import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAdmin } from '../../src/server/auth/users';
import { LOCK_SQL } from '../../src/server/backup/lock';
import { createDatabase } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { users } from '../../src/server/db/schema';
import { backupToolsAvailable, pgToolsDocker } from './helpers/backup-tools';
import { testDatabaseUrl } from './helpers/db';

const enabled = Boolean(testDatabaseUrl) && backupToolsAvailable();
const repo = fileURLToPath(new URL('../..', import.meta.url));
const tsx = path.join(repo, 'node_modules', 'tsx', 'dist', 'cli.mjs');

/** `spuntino backup ...` as the server runs it: a process of its own, judged by output and exit code. */
describe.skipIf(!enabled)('command line: backup commands', { timeout: 120_000 }, () => {
  const dbName = `spuntino_cli_${randomBytes(4).toString('hex')}_test`;
  let database: ReturnType<typeof createDatabase>;
  let root: string;
  let env: NodeJS.ProcessEnv;

  beforeAll(async () => {
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE DATABASE "${dbName}"`);
    await admin.end();
    const u = new URL(testDatabaseUrl!);
    u.pathname = `/${dbName}`;
    await runMigrations(u.toString());
    database = createDatabase(u.toString(), { max: 2 });
    root = await mkdtemp(path.join(tmpdir(), 'spuntino-cli-'));
    env = {
      ...process.env,
      NODE_ENV: 'test',
      APP_BASE_URL: 'https://spuntino.test',
      DATABASE_URL: u.toString(),
      APP_SECRET_KEY: randomBytes(32).toString('base64'),
      BACKUP_DIR: path.join(root, 'backups'),
      UPLOADS_DIR: path.join(root, 'uploads'),
      PG_TOOLS_DOCKER: pgToolsDocker ?? undefined,
    };
  }, 60_000);

  afterAll(async () => {
    await database?.close();
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.end();
    if (root) await rm(root, { recursive: true, force: true });
  }, 60_000);

  const cli = (args: string[], over: NodeJS.ProcessEnv = {}) =>
    new Promise<{ code: number; out: string; err: string }>((resolve) => {
      execFile(
        process.execPath,
        [tsx, 'src/cli/index.ts', ...args],
        { cwd: repo, env: { ...env, ...over }, timeout: 90_000 },
        (error, out, err) => resolve({ code: error ? Number(error.code ?? -1) : 0, out, err }),
      );
    });
  const archives = async () => (await readdir(env.BACKUP_DIR!)).filter((f) => f.endsWith('.age')).sort();
  const usernames = async () => (await database.db.select({ u: users.username }).from(users)).map((r) => r.u).sort();

  it('refuses an unknown or incomplete command (64) and a missing key (78)', async () => {
    for (const args of [['backup'], ['backup', 'erase'], ['backup', 'restore'], ['backup', 'run', '--now']]) {
      const res = await cli(args);
      expect([args, res.code]).toEqual([args, 64]);
      expect(res.out).toContain('Uso: spuntino');
    }
    const noKey = await cli(['backup', 'list'], { APP_SECRET_KEY: undefined });
    expect(noKey.code).toBe(78);
    expect(noKey.err).toContain('APP_SECRET_KEY');
  });

  it('prints the key for decrypting by hand, the warning apart from it', async () => {
    const res = await cli(['backup', 'identity']);
    expect(res.code).toBe(0);
    expect(res.out.trim()).toMatch(/^AGE-SECRET-KEY-1[0-9A-Z]+$/);
    expect(res.err).toContain('Chiave segreta');
  });

  it('has nothing to do on a tick while the schedule is off', async () => {
    const res = await cli(['backup', 'tick']);
    expect([res.code, res.out.trim()]).toEqual([0, 'Nessun backup dovuto.']);
  });

  it('runs a backup, lists it and restores it', async () => {
    await createAdmin(database.db, 'prima');
    const run = await cli(['backup', 'run']);
    expect(run.code).toBe(0);
    const [file] = await archives();
    expect(run.out).toContain(`Backup creato: ${path.join(env.BACKUP_DIR!, file!)}`);

    const preUpdate = await cli(['backup', 'run', '--pre-update']);
    expect(preUpdate.code).toBe(0);
    const list = await cli(['backup', 'list']);
    expect(list.code).toBe(0);
    const rows = list.out
      .trim()
      .split('\n')
      .map((line) => line.split('\t'));
    expect(rows.map((r) => [r[1], r[2]])).toEqual([
      ['pre_update', 'success'],
      ['manual', 'success'],
    ]);

    await createAdmin(database.db, 'dopo');
    const restore = await cli(['backup', 'restore', path.join(env.BACKUP_DIR!, file!)]);
    expect(restore.code).toBe(0);
    expect(restore.out).toContain('Ripristino completato.');
    expect(await usernames()).toEqual(['prima']);
  });

  it('a restore that fails says why, that the database is unchanged, and exits 1', async () => {
    const before = await usernames();
    const junk = path.join(root, 'junk.tar.age');
    await writeFile(junk, 'non un backup');
    const res = await cli(['backup', 'restore', junk]);
    expect(res.code).toBe(1);
    expect(res.err).toContain('Ripristino non riuscito:');
    expect(res.err).toContain('Il database non è stato modificato.');
    expect(await usernames()).toEqual(before);
  });

  it('exits 75 while another backup or restore holds the lock', async () => {
    await database.db.transaction(async (tx) => {
      await tx.execute(LOCK_SQL);
      const res = await cli(['backup', 'run']);
      expect([res.code, res.err.trim()]).toEqual([75, 'È già in corso un backup o un ripristino.']);
    });
  });
});
