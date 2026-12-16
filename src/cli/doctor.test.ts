import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clockCheck, folderChecks, formatChecks, pgMajor, toolChecks } from './doctor';

const runner = (table: Record<string, { status: number | null; stdout?: string }>) => (command: string) => ({
  status: table[command]?.status ?? null,
  stdout: table[command]?.stdout ?? '',
});

describe('doctor', () => {
  it('reads the pg_dump major version', () => {
    expect(pgMajor('pg_dump (PostgreSQL) 17.2 (Debian 17.2-1.pgdg13+1)')).toBe(17);
    expect(pgMajor('something else')).toBeNull();
  });

  it('fails on missing tools or a pg_dump older than the server, warns on missing smbclient', () => {
    const all = runner({
      pg_dump: { status: 0, stdout: 'pg_dump (PostgreSQL) 17.2' },
      psql: { status: 0 },
      age: { status: 0 },
      tar: { status: 0 },
      smbclient: { status: 0 },
    });
    expect(toolChecks(all, 17).every((c) => c.status === 'ok')).toBe(true);
    const old = runner({ pg_dump: { status: 0, stdout: 'pg_dump (PostgreSQL) 15.8' }, psql: { status: 0 } });
    const checks = toolChecks(old, 17);
    expect(checks.find((c) => c.name === 'pg_dump')).toMatchObject({ status: 'fail' });
    expect(checks.find((c) => c.name === 'age')).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('apt install age'),
    });
    expect(checks.find((c) => c.name === 'smbclient')).toMatchObject({ status: 'warn' });
  });

  it('checks the clock sync on Linux only', () => {
    expect(clockCheck(runner({ timedatectl: { status: 0, stdout: 'yes\n' } }), 'linux').status).toBe('ok');
    expect(clockCheck(runner({ timedatectl: { status: 0, stdout: 'no\n' } }), 'linux')).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('2FA'),
    });
    expect(clockCheck(runner({}), 'linux').status).toBe('warn');
    expect(clockCheck(runner({}), 'win32').status).toBe('warn');
  });

  it('checks that the folders are writable', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spuntino-doctor-'));
    try {
      const [uploads, backups] = folderChecks({ uploadsDir: dir, backupDir: join(dir, 'missing') });
      expect(uploads!.status).toBe('ok');
      expect(backups!.status).toBe('fail');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('formats one line per check', () => {
    expect(
      formatChecks([
        { name: 'a', status: 'ok', detail: 'x' },
        { name: 'b', status: 'fail', detail: 'y' },
      ]),
    ).toBe('OK   a: x\nERR  b: y');
  });
});
