import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  clockCheck,
  folderChecks,
  formatChecks,
  pgMajor,
  proxyCheck,
  rcloneCheck,
  toolChecks,
  tunnelChecks,
} from './doctor';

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

  it('warns about a missing rclone only when a cloud destination is active', () => {
    expect(rcloneCheck(runner({ rclone: { status: 0 } }), true)).toMatchObject({ status: 'ok', detail: 'presente' });
    expect(rcloneCheck(runner({}), false).status).toBe('ok');
    expect(rcloneCheck(runner({}), true)).toMatchObject({
      status: 'warn',
      detail: expect.stringContaining('apt install rclone'),
    });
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

  it('checks the Cloudflare tunnel only behind Cloudflare', () => {
    const cfg = { TRUST_PROXY: 'cloudflare' as const, APP_BASE_URL: 'https://spuntino.example', PORT: 3000 };
    const yml = [
      'tunnel: 8d3c2f1e-1111-4222-8333-0123456789ab',
      'ingress:',
      '  - hostname: spuntino.example',
      '    service: http://127.0.0.1:3000',
      '  - service: http_status:404',
    ].join('\n');
    const active = runner({ systemctl: { status: 0, stdout: 'active\n' } });
    expect(tunnelChecks({ ...cfg, TRUST_PROXY: 'loopback' }, active, () => yml)).toEqual([]);
    expect(tunnelChecks(cfg, active, () => yml).map((c) => c.status)).toEqual(['ok', 'ok']);

    const [service] = tunnelChecks(cfg, runner({ systemctl: { status: 3, stdout: 'failed\n' } }), () => yml);
    expect(service).toMatchObject({ status: 'fail', detail: expect.stringContaining('systemctl status cloudflared') });
    expect(tunnelChecks(cfg, runner({}), () => yml)[0]!.status).toBe('warn');

    const other = tunnelChecks({ ...cfg, APP_BASE_URL: 'https://nuovo.example' }, active, () => yml)[1];
    expect(other).toMatchObject({ status: 'fail', detail: expect.stringContaining('nuovo.example') });
    expect(tunnelChecks({ ...cfg, PORT: 3001 }, active, () => yml)[1]).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('3001'),
    });
    expect(tunnelChecks(cfg, active, () => null)[1]).toMatchObject({ status: 'warn' });
  });

  it('fails when Caddy is in front of an app that trusts Cloudflare', () => {
    const cfg = { TRUST_PROXY: 'cloudflare' as const, APP_BASE_URL: 'https://spuntino.example', PORT: 3000 };
    const active = runner({ systemctl: { status: 0, stdout: 'active\n' } });
    const caddy = 'spuntino.example {\n\treverse_proxy 127.0.0.1:3000\n}\n';
    const names = (file: string | null, run = active) =>
      tunnelChecks(
        cfg,
        run,
        () => null,
        () => file,
      )
        .filter((c) => c.status === 'fail')
        .map((c) => c.name);
    expect(names(caddy)).toContain('proxy davanti all’app');
    // Another site on another port, no Caddy at all, or a stopped one: nothing to say.
    expect(names('altro.example {\n\treverse_proxy 127.0.0.1:30001\n}\n')).toEqual([]);
    expect(names(null)).toEqual([]);
    expect(names(caddy, runner({ systemctl: { status: 3, stdout: 'inactive\n' } }))).not.toContain(
      'proxy davanti all’app',
    );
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

describe('proxyCheck', () => {
  const cfg = { TRUST_PROXY: 'none' as const, APP_BASE_URL: 'https://spuntino.example', HOST: '127.0.0.1' };
  it('warns when the addresses of the visitors are lost behind the proxy', () => {
    expect(proxyCheck(cfg)).toMatchObject({ status: 'warn', detail: expect.stringContaining('loopback') });
  });
  it('is happy with a trusted proxy, and with no proxy at all', () => {
    expect(proxyCheck({ ...cfg, TRUST_PROXY: 'loopback' }).status).toBe('ok');
    expect(proxyCheck({ ...cfg, APP_BASE_URL: 'http://localhost:3000' }).status).toBe('ok');
  });
});
