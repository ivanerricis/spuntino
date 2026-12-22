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

/**
 * The test NAS (compose.dev.yaml, profile "nas"; a container started by the workflow in CI). In development
 * smbclient runs inside it (SMB_TOOLS_DOCKER=spuntino-samba-1), because Windows already holds port 445.
 * SMB_TEST_HOST / SMB_TEST_PASSWORD override the defaults of that container.
 */
export const smbToolsDocker = process.env.SMB_TOOLS_DOCKER || undefined;
export const smbTestTarget = {
  host: process.env.SMB_TEST_HOST || '127.0.0.1',
  share: 'backups',
  domain: '',
  username: 'spuntino',
  password: process.env.SMB_TEST_PASSWORD || 'nas dev%only=#;"q',
};

export function smbAvailable(): boolean {
  const ok = smbToolsDocker
    ? works('docker', ['exec', smbToolsDocker, 'smbclient', '--version'])
    : works('smbclient', ['--version']) && Boolean(process.env.SMB_TEST_HOST || process.env.CI);
  if (!ok && process.env.CI) throw new Error('smbclient or the test Samba missing in CI');
  return ok;
}

/**
 * The fake S3 for the cloud destinations (compose.dev.yaml, profile "cloud"; a container started by the
 * workflow in CI). Without a local rclone, set RCLONE_TOOLS_DOCKER=spuntino-rclone-1: MinIO is then reached
 * through the compose network. CLOUD_TEST_ENDPOINT / _ACCESS_KEY / _SECRET_KEY / _BUCKET override the defaults.
 */
export const rcloneToolsDocker = process.env.RCLONE_TOOLS_DOCKER || undefined;
export const cloudTest = {
  endpoint: process.env.CLOUD_TEST_ENDPOINT || (rcloneToolsDocker ? 'http://minio:9000' : 'http://127.0.0.1:9010'),
  accessKey: process.env.CLOUD_TEST_ACCESS_KEY || 'spuntino',
  secretKey: process.env.CLOUD_TEST_SECRET_KEY || 'spuntino-dev-only',
  bucket: process.env.CLOUD_TEST_BUCKET || 'spuntino-test',
};

/** The text an admin would paste for the test S3. */
export function cloudConfig(over: Partial<typeof cloudTest> = {}): string {
  const c = { ...cloudTest, ...over };
  return [
    '[prova]',
    'type = s3',
    'provider = Minio',
    `access_key_id = ${c.accessKey}`,
    `secret_access_key = ${c.secretKey}`,
    `endpoint = ${c.endpoint}`,
    '',
  ].join('\n');
}

export function cloudAvailable(): boolean {
  const ok = rcloneToolsDocker
    ? works('docker', ['exec', rcloneToolsDocker, 'rclone', 'version'])
    : works('rclone', ['version']) && Boolean(process.env.CLOUD_TEST_ENDPOINT || process.env.CI);
  if (!ok && process.env.CI) throw new Error('rclone or the test MinIO missing in CI');
  return ok;
}
