import { spawnSync } from 'node:child_process';
import { accessSync, constants, readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { childEnv } from '../server/backup/tools';
import type { AppConfig } from '../server/config';
import { findMigrationsDir } from '../server/db/migrate';

/**
 * `spuntino doctor`: checks the installation the way the service sees it (same configuration file):
 * database and migrations, backup tools, writable folders and the clock, which TOTP depends on.
 * Prints one line per check; never prints secrets.
 */
export type CheckStatus = 'ok' | 'warn' | 'fail';
export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
}

type Run = (command: string, args: string[]) => { status: number | null; stdout: string };

const defaultRun: Run = (command, args) => {
  const r = spawnSync(command, args, { encoding: 'utf8', env: childEnv(), timeout: 10_000, windowsHide: true });
  return { status: r.error ? null : r.status, stdout: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};

/** Major version printed by `pg_dump --version` ("pg_dump (PostgreSQL) 17.2 (Debian 17.2-1)" → 17). */
export function pgMajor(output: string): number | null {
  const m = /\(PostgreSQL\)\s+(\d+)/.exec(output);
  return m ? Number(m[1]) : null;
}

export function toolChecks(run: Run = defaultRun, serverMajor: number | null = null): Check[] {
  const checks: Check[] = [];
  const dump = run('pg_dump', ['--version']);
  const major = dump.status === 0 ? pgMajor(dump.stdout) : null;
  if (major === null)
    checks.push({ name: 'pg_dump', status: 'fail', detail: 'mancante: apt install postgresql-client' });
  else if (serverMajor !== null && major < serverMajor)
    checks.push({
      name: 'pg_dump',
      status: 'fail',
      detail: `versione ${major} più vecchia del server (${serverMajor}): i backup non funzionerebbero`,
    });
  else checks.push({ name: 'pg_dump', status: 'ok', detail: `PostgreSQL ${major}` });
  for (const [tool, args, pkg] of [
    ['psql', ['--version'], 'postgresql-client'],
    ['age', ['--version'], 'age'],
    ['tar', ['--version'], 'tar'],
  ] as const) {
    const ok = run(tool, [...args]).status === 0;
    checks.push({ name: tool, status: ok ? 'ok' : 'fail', detail: ok ? 'presente' : `mancante: apt install ${pkg}` });
  }
  const smb = run('smbclient', ['--version']).status === 0;
  checks.push({
    name: 'smbclient',
    status: smb ? 'ok' : 'warn',
    detail: smb ? 'presente' : 'mancante: serve solo per le copie sul NAS (apt install smbclient)',
  });
  return checks;
}

/** rclone is needed only for the cloud copies: a warning when one is active, otherwise just a note. */
export function rcloneCheck(run: Run = defaultRun, inUse = false): Check {
  if (run('rclone', ['version']).status === 0) return { name: 'rclone', status: 'ok', detail: 'presente' };
  return inUse
    ? { name: 'rclone', status: 'warn', detail: 'mancante: le copie sul cloud non funzionano (apt install rclone)' }
    : { name: 'rclone', status: 'ok', detail: 'non installato: serve solo per le copie sul cloud' };
}

/** systemd-timesyncd (or chrony) must keep the clock in sync, or 2FA codes are refused. */
export function clockCheck(run: Run = defaultRun, platform: NodeJS.Platform = process.platform): Check {
  if (platform !== 'linux') return { name: 'orologio', status: 'warn', detail: 'controllo disponibile solo su Linux' };
  const r = run('timedatectl', ['show', '-p', 'NTPSynchronized', '--value']);
  if (r.status !== 0) return { name: 'orologio', status: 'warn', detail: 'timedatectl non disponibile' };
  return r.stdout.trim() === 'yes'
    ? { name: 'orologio', status: 'ok', detail: 'sincronizzato' }
    : {
        name: 'orologio',
        status: 'fail',
        detail: 'non sincronizzato: i codici 2FA verranno rifiutati (systemctl enable --now systemd-timesyncd)',
      };
}

/**
 * With TRUST_PROXY=cloudflare: the cloudflared service runs, and the tunnel set up by install.sh serves the
 * domain of APP_BASE_URL on the app's port. A tunnel managed elsewhere (no local config) is noted, not failed.
 * Caddy must not be in front of the app: it passes on a CF-Connecting-IP forged by the client.
 */
export function tunnelChecks(
  config: Pick<AppConfig, 'TRUST_PROXY' | 'APP_BASE_URL' | 'PORT'>,
  run: Run = defaultRun,
  readConfig: () => string | null = () => {
    try {
      return readFileSync('/etc/cloudflared/config.yml', 'utf8');
    } catch {
      return null;
    }
  },
  readCaddyfile: () => string | null = () => {
    try {
      return readFileSync('/etc/caddy/Caddyfile', 'utf8');
    } catch {
      return null;
    }
  },
): Check[] {
  if (config.TRUST_PROXY !== 'cloudflare') return [];
  const checks: Check[] = [];
  const state = run('systemctl', ['is-active', 'cloudflared']).stdout.trim();
  if (state === 'active') checks.push({ name: 'tunnel cloudflare', status: 'ok', detail: 'cloudflared attivo' });
  else if (/^(inactive|failed|activating|deactivating|unknown)$/.test(state))
    checks.push({
      name: 'tunnel cloudflare',
      status: 'fail',
      detail: `cloudflared non attivo (${state}): sudo systemctl status cloudflared`,
    });
  else checks.push({ name: 'tunnel cloudflare', status: 'warn', detail: 'stato di cloudflared non leggibile' });

  const toApp = new RegExp(`^\\s*reverse_proxy\\s.*(127\\.0\\.0\\.1|localhost):${config.PORT}\\b`, 'm');
  if (toApp.test(readCaddyfile() ?? '') && run('systemctl', ['is-active', 'caddy']).stdout.trim() === 'active')
    checks.push({
      name: 'proxy davanti all’app',
      status: 'fail',
      detail: 'Caddy con TRUST_PROXY=cloudflare: i limiti di tentativi si possono aggirare (vedi la guida)',
    });

  const yml = readConfig();
  if (yml === null) {
    checks.push({
      name: 'configurazione tunnel',
      status: 'warn',
      detail: 'nessun /etc/cloudflared/config.yml: tunnel gestito altrove, nome e porta non controllati',
    });
    return checks;
  }
  const host = new URL(config.APP_BASE_URL).hostname;
  const hosts = [...yml.matchAll(/^\s*-?\s*hostname:\s*["']?([^\s"']+)/gm)].map((m) => m[1]!.toLowerCase());
  const ports = [...yml.matchAll(/^\s*-?\s*service:\s*["']?https?:\/\/[^\s:/"']+:(\d+)/gm)].map((m) => Number(m[1]));
  if (!hosts.includes(host.toLowerCase()))
    checks.push({
      name: 'configurazione tunnel',
      status: 'fail',
      detail: `il tunnel serve ${hosts.join(', ') || 'nessun nome'}, ma APP_BASE_URL è ${host}`,
    });
  else if (!ports.includes(config.PORT))
    checks.push({
      name: 'configurazione tunnel',
      status: 'fail',
      detail: `il tunnel non punta alla porta dell'app (${config.PORT})`,
    });
  else checks.push({ name: 'configurazione tunnel', status: 'ok', detail: `${host} → porta ${config.PORT}` });
  return checks;
}

/** Behind a proxy on this machine, without TRUST_PROXY every visitor has the proxy's address: one locks out all. */
export function proxyCheck(config: Pick<AppConfig, 'TRUST_PROXY' | 'APP_BASE_URL' | 'HOST'>): Check {
  const behindProxy =
    config.APP_BASE_URL.startsWith('https:') && ['127.0.0.1', '::1', 'localhost'].includes(config.HOST);
  return config.TRUST_PROXY === 'none' && behindProxy
    ? {
        name: 'indirizzo dei visitatori',
        status: 'warn',
        detail:
          'TRUST_PROXY=none dietro un proxy: tutti risultano 127.0.0.1 e i limiti di tentativi valgono per tutti insieme (di solito TRUST_PROXY=loopback)',
      }
    : { name: 'indirizzo dei visitatori', status: 'ok', detail: `TRUST_PROXY=${config.TRUST_PROXY}` };
}

export function folderChecks(config: Pick<AppConfig, 'uploadsDir' | 'backupDir'>): Check[] {
  return [
    ['foto', config.uploadsDir],
    ['backup', config.backupDir],
  ].map(([name, dir]) => {
    try {
      accessSync(dir!, constants.W_OK);
      return { name: `cartella ${name}`, status: 'ok' as const, detail: dir! };
    } catch {
      return { name: `cartella ${name}`, status: 'fail' as const, detail: `${dir} non esiste o non è scrivibile` };
    }
  });
}

export async function databaseChecks(
  url: string,
): Promise<{ checks: Check[]; serverMajor: number | null; cloudInUse: boolean }> {
  const sql = postgres(url, { max: 1, onnotice: () => {}, connect_timeout: 5 });
  try {
    const [row] = await sql<{ num: string }[]>`select current_setting('server_version_num') as num`;
    const serverMajor = Math.floor(Number(row!.num) / 10_000);
    const journal = JSON.parse(readFileSync(join(findMigrationsDir(), 'meta', '_journal.json'), 'utf8')) as {
      entries: unknown[];
    };
    const [applied] = await sql<{ n: number }[]>`
      select count(*)::int as n from drizzle.__drizzle_migrations`.catch(() => [{ n: 0 }]);
    const missing = journal.entries.length - (applied?.n ?? 0);
    // Compared as text, and allowed to fail: the database may not be migrated yet.
    const [cloud] = await sql<{ n: number }[]>`
      select count(*)::int as n from backup_destinations where kind::text = 'cloud' and enabled`.catch(() => [
      { n: 0 },
    ]);
    return {
      serverMajor,
      cloudInUse: (cloud?.n ?? 0) > 0,
      checks: [
        { name: 'database', status: 'ok', detail: `PostgreSQL ${serverMajor} raggiungibile` },
        missing <= 0
          ? { name: 'migrazioni', status: 'ok', detail: `${journal.entries.length} applicate` }
          : { name: 'migrazioni', status: 'fail', detail: `${missing} da applicare: spuntino db migrate` },
      ],
    };
  } catch (err) {
    const code = (err as { code?: string }).code ?? 'errore';
    return {
      serverMajor: null,
      cloudInUse: false,
      checks: [{ name: 'database', status: 'fail', detail: `non raggiungibile (${code})` }],
    };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

export function formatChecks(checks: Check[]): string {
  const mark = { ok: 'OK  ', warn: 'AVV ', fail: 'ERR ' };
  return checks.map((c) => `${mark[c.status]} ${c.name}: ${c.detail}`).join('\n');
}
