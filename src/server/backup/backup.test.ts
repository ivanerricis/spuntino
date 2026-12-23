import { createReadStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { bech32Encode, deriveAgeKeyPair } from './age-key';
import { checkEntries } from './archive';
import { maintenanceGuard, createMaintenanceRoutes } from './routes';
import type { BackupService } from './service';
import { backupFileName } from './service';
import { compareSchemaVersions, isDue, latestSchemaVersion, nextSlot, previousSlot } from './schedule';
import { BackupError, classifyError, pgEnv, pgStep, runPipeline } from './tools';

describe('age key derived from APP_SECRET_KEY', () => {
  it('encodes bech32 like BIP 173', () => {
    // Reference vectors from BIP 173.
    expect(bech32Encode('a', new Uint8Array())).toBe('a12uel5l');
    expect(bech32Encode('abcdef', new Uint8Array(Buffer.from('00443214c74254b635cf84653a56d7c675be77df', 'hex')))).toBe(
      'abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxw',
    );
  });

  it('is stable for the same key and different for another one', () => {
    const key = Buffer.alloc(32, 7);
    const a = deriveAgeKeyPair(key);
    expect(deriveAgeKeyPair(Buffer.alloc(32, 7))).toEqual(a);
    expect(a.identity).toMatch(/^AGE-SECRET-KEY-1[0-9A-Z]{58}$/);
    expect(a.recipient).toMatch(/^age1[0-9a-z]{58}$/);
    expect(deriveAgeKeyPair(Buffer.alloc(32, 8)).recipient).not.toBe(a.recipient);
  });
});

describe('schedule', () => {
  const daily = { frequency: 'daily' as const, timeLocal: '03:30', weekday: null };
  const sunday = { frequency: 'weekly' as const, timeLocal: '04:00', weekday: 7 };
  // Local time, like the server: Wednesday 17 June 2026.
  const wed = (h: number, m = 0) => new Date(2026, 5, 17, h, m);

  it('finds the previous and next slot, daily and weekly', () => {
    expect(previousSlot(daily, wed(10))).toEqual(new Date(2026, 5, 17, 3, 30));
    expect(previousSlot(daily, wed(2))).toEqual(new Date(2026, 5, 16, 3, 30));
    expect(nextSlot(daily, wed(2))).toEqual(new Date(2026, 5, 17, 3, 30));
    expect(nextSlot(daily, wed(3, 30))).toEqual(new Date(2026, 5, 18, 3, 30));
    expect(previousSlot(sunday, wed(10))).toEqual(new Date(2026, 5, 14, 4, 0));
    expect(nextSlot(sunday, wed(10))).toEqual(new Date(2026, 5, 21, 4, 0));
  });

  it('is due once per slot, never for a slot before the settings were saved', () => {
    const s = { ...daily, enabled: true };
    const savedYesterday = new Date(2026, 5, 16, 12);
    expect(isDue(s, { now: wed(10), settingsUpdatedAt: savedYesterday, lastScheduledStart: null })).toBe(true);
    // Already ran after today's slot.
    expect(isDue(s, { now: wed(10), settingsUpdatedAt: savedYesterday, lastScheduledStart: wed(3, 31) })).toBe(false);
    // Saved after today's slot: wait for tomorrow.
    expect(isDue(s, { now: wed(10), settingsUpdatedAt: wed(9), lastScheduledStart: null })).toBe(false);
    expect(
      isDue({ ...s, enabled: false }, { now: wed(10), settingsUpdatedAt: savedYesterday, lastScheduledStart: null }),
    ).toBe(false);
  });

  it('reads and compares migration tags', () => {
    expect(latestSchemaVersion()).toMatch(/^\d{4}_/);
    expect(compareSchemaVersions('0003_profile', '0004_rating_image')).toBeLessThan(0);
    expect(compareSchemaVersions('0004_rating_image', '0004_rating_image')).toBe(0);
  });

  it('names files after the local time and trigger', () => {
    expect(backupFileName(new Date(2026, 11, 5, 3, 7, 9), 'pre_restore')).toBe(
      'spuntino-20261205-030709-pre_restore.tar.age',
    );
  });
});

describe('PostgreSQL tools', () => {
  it('passes the connection through the environment, never on the command line', () => {
    const step = pgStep({ databaseUrl: 'postgres://app:s%40cret@db.local:5433/spuntino?sslmode=require' }, 'pg_dump', [
      '-Fc',
    ]);
    expect(step).toEqual({
      command: 'pg_dump',
      args: ['-Fc'],
      env: {
        PGHOST: 'db.local',
        PGPORT: '5433',
        PGUSER: 'app',
        PGPASSWORD: 's@cret',
        PGDATABASE: 'spuntino',
        PGSSLMODE: 'require',
      },
    });
    expect(step.args.join(' ')).not.toContain('s@cret');
  });

  it('supports the Unix socket with peer auth', () => {
    expect(pgEnv('postgres:///spuntino?host=/run/postgresql')).toEqual({
      PGHOST: '/run/postgresql',
      PGDATABASE: 'spuntino',
    });
  });

  it('reads the URL that deploy/install.sh writes (socket wins over localhost, user named)', () => {
    // Exactly the line in install.sh: WHATWG URL rejects an empty host after a user (postgres://user@/db).
    expect(pgEnv('postgres://spuntino@localhost/spuntino?host=/var/run/postgresql')).toEqual({
      PGHOST: '/var/run/postgresql',
      PGUSER: 'spuntino',
      PGDATABASE: 'spuntino',
    });
  });

  it('runs inside the dev container with only user, password and database', () => {
    const step = pgStep(
      { databaseUrl: 'postgres://spuntino:pw@127.0.0.1:5434/spuntino_x', dockerContainer: 'spuntino-postgres-1' },
      'psql',
      ['-X'],
    );
    expect(step.command).toBe('docker');
    expect(step.args).toEqual([
      'exec',
      '-i',
      '-e',
      'PGUSER',
      '-e',
      'PGPASSWORD',
      '-e',
      'PGDATABASE',
      'spuntino-postgres-1',
      'psql',
      '-X',
    ]);
    expect(step.env).toEqual({ PGUSER: 'spuntino', PGPASSWORD: 'pw', PGDATABASE: 'spuntino_x' });
  });

  // Exits at once, but a grandchild keeps its stderr open, so 'close' comes much later.
  const holdStderr =
    "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], " +
    "{ stdio: ['ignore', 'ignore', 'inherit'], detached: true, windowsHide: true }); process.exit(3)";

  it('classifies failures', async () => {
    await expect(
      runPipeline([{ step: { command: 'spuntino-no-such-tool', args: [] }, failCode: 'database' }], {
        timeoutMs: 5000,
      }),
    ).rejects.toMatchObject({ code: 'tool_missing' });
    await expect(
      runPipeline([{ step: { command: process.execPath, args: ['-e', 'process.exit(3)'] }, failCode: 'database' }], {
        timeoutMs: 5000,
      }),
    ).rejects.toMatchObject({ code: 'database' });
    await expect(
      runPipeline(
        [{ step: { command: process.execPath, args: ['-e', 'setTimeout(() => {}, 10000)'] }, failCode: 'database' }],
        {
          timeoutMs: 200,
        },
      ),
    ).rejects.toMatchObject({ code: 'timeout' });
    // A missing input file rejects (and stops the process at once) instead of crashing the server.
    const started = Date.now();
    await expect(
      runPipeline(
        [{ step: { command: process.execPath, args: ['-e', 'process.stdin.resume()'] }, failCode: 'database' }],
        { input: createReadStream(path.join(os.tmpdir(), 'spuntino-no-such-file.dump')), timeoutMs: 10_000 },
      ),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(Date.now() - started).toBeLessThan(5000);
    // A reader that stops early (like pg_restore --list) must not leave the pipeline waiting forever.
    const big = Readable.from(
      (function* () {
        for (let i = 0; i < 400; i++) yield Buffer.alloc(64 * 1024, 1);
      })(),
    );
    await expect(
      runPipeline([{ step: { command: process.execPath, args: ['-e', 'process.exit(0)'] }, failCode: 'database' }], {
        input: big,
        timeoutMs: 10_000,
      }),
    ).resolves.toBe('');
    const out = await runPipeline(
      [
        {
          step: { command: process.execPath, args: ['-e', 'process.stdin.pipe(process.stdout)'] },
          failCode: 'database',
        },
        {
          step: {
            command: process.execPath,
            args: ['-e', "process.stdin.on('data', d => process.stdout.write(String(d).toUpperCase()))"],
          },
          failCode: 'database',
        },
      ],
      { input: 'ciao', timeoutMs: 5000 },
    );
    expect(out).toBe('CIAO');
    // The step that fails first is the cause, even when its 'close' comes last: here a grandchild keeps the first
    // step's stderr open, as can happen with age, and the second step fails only because its input ended.
    await expect(
      runPipeline(
        [
          { step: { command: process.execPath, args: ['-e', holdStderr] }, failCode: 'encrypt' },
          {
            step: {
              command: process.execPath,
              args: ['-e', "process.stdin.resume().on('end', () => process.exit(4))"],
            },
            failCode: 'invalid_archive',
          },
        ],
        { timeoutMs: 10_000 },
      ),
    ).rejects.toMatchObject({ code: 'encrypt' });
    expect(classifyError(Object.assign(new Error('x'), { code: 'ENOSPC' })).code).toBe('disk_full');
    expect(classifyError(Object.assign(new Error('x'), { code: 'EACCES' })).code).toBe('permission');
    expect(classifyError(new BackupError('busy')).code).toBe('busy');
    expect(classifyError('?').code).toBe('unknown');
  }, 20_000);

  it('blames the step that failed by itself, whatever the order of the exits', async () => {
    // The exits can be seen in the wrong order: the reader first, then the step that left it without input.
    const node = (code: string) => ({ command: process.execPath, args: ['-e', code] });
    const pair = (first: string, second: string) =>
      runPipeline(
        [
          { step: node(first), failCode: 'encrypt' },
          { step: node(second), failCode: 'invalid_archive' },
        ],
        { timeoutMs: 10_000 },
      );
    await expect(pair('setTimeout(() => process.exit(3), 250)', holdStderr)).rejects.toMatchObject({ code: 'encrypt' });
    // A writer whose reader failed is not the cause, whether it is killed or stops by itself.
    await expect(pair('setTimeout(() => {}, 9000)', 'process.exit(4)')).rejects.toMatchObject({
      code: 'invalid_archive',
    });
    await expect(
      pair("setTimeout(() => { console.error('write EPIPE'); process.exit(1); }, 250)", holdStderr),
    ).rejects.toMatchObject({ code: 'invalid_archive' });
  }, 30_000);
});

describe('archive entries', () => {
  const ok = ['manifest.json', 'db.dump', 'uploads/', 'uploads/places/', 'uploads/places/a.webp'];

  it('accepts the manifest, the dump and one folder', () => {
    expect(checkEntries(ok, ['-rw-r--r-- 0 manifest.json', 'drwx------ uploads/'])).toEqual({
      uploadsEntry: 'uploads',
    });
    expect(checkEntries(['./manifest.json', './db.dump'], [])).toEqual({ uploadsEntry: null });
  });

  it.each([
    [['manifest.json', 'db.dump', '/etc/passwd'], []],
    [['manifest.json', 'db.dump', 'uploads/../../x'], []],
    [['manifest.json', 'db.dump', 'C:/Windows/x'], []],
    [['manifest.json', 'db.dump', 'uploads/a', 'other/b'], []],
    [['manifest.json', 'uploads/a'], []],
    [ok, ['lrwxrwxrwx 0 uploads/x -> /etc']],
    [ok, ['-rw-r--r-- 0 uploads/b link to uploads/a']],
  ])('rejects %j', (names, verbose) => {
    expect(() => checkEntries(names, verbose)).toThrow(BackupError);
  });
});

describe('maintenance mode', () => {
  const app = (inMaintenance: boolean) => {
    const service = {
      inMaintenance: () => inMaintenance,
      restoreStatus: (id: string) =>
        id === 'r1' ? { status: 'running', errorCode: null, committed: false } : undefined,
    } as unknown as BackupService;
    const a = new Hono();
    const api = new Hono();
    api.use(maintenanceGuard(service, undefined));
    api.route('/maintenance', createMaintenanceRoutes(service));
    api.get('/version', (c) => c.json({ v: 1 }));
    api.get('/places', (c) => c.json({ ok: true }));
    a.route('/api', api);
    return a;
  };

  it('answers 503 everywhere except the status routes and the version', async () => {
    const a = app(true);
    const res = await a.request('/api/places');
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('30');
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('maintenance');
    expect((await a.request('/api/version')).status).toBe(200);
    expect(await (await a.request('/api/maintenance/restore/r1')).json()).toEqual({
      status: 'running',
      errorCode: null,
      committed: false,
    });
    expect((await a.request('/api/maintenance/restore/other')).status).toBe(404);
  });

  it('lets everything through otherwise', async () => {
    expect((await app(false).request('/api/places')).status).toBe(200);
  });
});
