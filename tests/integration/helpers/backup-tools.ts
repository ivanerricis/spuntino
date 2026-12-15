import { spawnSync } from 'node:child_process';

/**
 * The backup tests need the real programs: age, tar and the PostgreSQL 17 client (pg_dump, pg_restore, psql).
 * In development without a local client set PG_TOOLS_DOCKER=<container> (the dev PostgreSQL, e.g.
 * spuntino-postgres-1). In CI the workflow installs them and a missing tool fails the run instead of skipping.
 */
export const pgToolsDocker = process.env.PG_TOOLS_DOCKER || undefined;

function works(command: string, args: string[]): boolean {
  const r = spawnSync(command, args, { stdio: 'ignore', windowsHide: true });
  return r.status === 0;
}

export function backupToolsAvailable(): boolean {
  const pg = pgToolsDocker
    ? works('docker', ['exec', pgToolsDocker, 'pg_dump', '--version'])
    : works('pg_dump', ['--version']) && works('psql', ['--version']);
  const ok = pg && works('age', ['--version']) && works('tar', ['--version']);
  if (!ok && process.env.CI) throw new Error('Backup tools missing in CI: install postgresql-client-17 and age');
  return ok;
}
