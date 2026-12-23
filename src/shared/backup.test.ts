import { describe, expect, it } from 'vitest';
import { backupDestinationRequest, CLOUD_CONFIG_MAX, normalizeCloudPath, parseRcloneSection } from './backup';

const r2 = '[r2]\ntype = s3\nprovider = Cloudflare\naccess_key_id = a\nsecret_access_key = b\n';

describe('parseRcloneSection', () => {
  it('reads the backend and provider and renames the section', () => {
    const r = parseRcloneSection(r2);
    expect(r).toMatchObject({ ok: true, backend: 's3', provider: 'Cloudflare' });
    if (r.ok)
      expect(r.text).toBe('[spuntino]\ntype = s3\nprovider = Cloudflare\naccess_key_id = a\nsecret_access_key = b\n');
  });

  it('accepts Windows line ends, comments, blank lines and values with "="', () => {
    const r = parseRcloneSection('# made on my PC\r\n[drive]\r\n\r\ntype = drive\r\n; note\r\ntoken = {"a":"b=c"}\r\n');
    expect(r).toMatchObject({ ok: true, backend: 'drive', provider: null });
    if (r.ok)
      expect(r.entries).toEqual([
        ['type', 'drive'],
        ['token', '{"a":"b=c"}'],
      ]);
  });

  it.each(['onedrive', 'dropbox'])('accepts %s', (type) => {
    expect(parseRcloneSection(`[x]\ntype = ${type}\n`)).toMatchObject({ ok: true, backend: type });
  });

  it.each(['local', 'alias', 'sftp', 'crypt', 'union', 'combine'])('refuses the %s backend', (type) => {
    expect(parseRcloneSection(`[x]\ntype = ${type}\n`)).toEqual({ ok: false, error: 'admin.errors.cloud_backend' });
  });

  it.each([
    ['empty', ''],
    ['no section', 'type = s3\n'],
    ['two sections', '[a]\ntype = s3\n[b]\ntype = drive\n'],
    ['no type', '[a]\nprovider = Minio\n'],
    ['a line without "="', '[a]\ntype = s3\njunk\n'],
    ['a bad key', '[a]\ntype = s3\nBad-Key = 1\n'],
    ['a repeated key', '[a]\ntype = s3\ntype = drive\n'],
    ['a control character', '[a]\ntype = s3\nkey = a\u0007b\n'],
    ['a NUL', '[a]\ntype = s3\u0000\n'],
    ['too long', `[a]\ntype = s3\nk = ${'x'.repeat(CLOUD_CONFIG_MAX)}\n`],
    ['a server credentials file', '[a]\ntype = drive\nservice_account_file = /etc/spuntino/app.env\n'],
    ['shared credentials', '[a]\ntype = s3\nshared_credentials_file = /root/.aws/credentials\n'],
    ['an AWS profile', '[a]\ntype = s3\nprofile = default\n'],
    ['env_auth on', '[a]\ntype = s3\nenv_auth = true\n'],
  ])('refuses %s', (_name, raw) => {
    expect(parseRcloneSection(raw)).toEqual({ ok: false, error: 'admin.errors.cloud_config' });
  });

  const googleUri = (path: string) => `${'https'}://oauth2.googleapis.com${path}`;
  const account = (fields: object) => `[a]\ntype = drive\nservice_account_credentials = ${JSON.stringify(fields)}\n`;

  it.each([
    ...['drive', 'onedrive', 'dropbox', 's3'].flatMap((type) =>
      ['auth_url', 'token_url'].map((key) => [
        `${type} ${key}`,
        `[a]\ntype = ${type}\n${key} = https://evil.example/t\n`,
      ]),
    ),
    ...['tenant_url', 'download_url', 'sts_endpoint', 'ibm_iam_endpoint'].map((key) => [
      key,
      `[a]\ntype = s3\n${key} = https://evil.test/\n`,
    ]),
    ['a foreign token_uri', account({ type: 'service_account', token_uri: 'https://evil.example/token' })],
    ['a token_uri in capitals', account({ TOKEN_URI: 'https://evil.example/token' })],
    ['a plain http token_uri', account({ token_uri: `${'http'}://oauth2.googleapis.com/token` })],
    ['a look-alike host', account({ token_uri: 'https://oauth2.googleapis.com.example/token' })],
    ['another credential type', account({ type: 'external_account' })],
    ['unreadable credentials', '[a]\ntype = drive\nservice_account_credentials = """\n'],
  ])('refuses a redirect: %s', (_name, raw) => {
    expect(parseRcloneSection(raw!)).toEqual({ ok: false, error: 'admin.errors.cloud_config' });
  });

  it.each([
    ['empty addresses', '[a]\ntype = drive\nauth_url =\ntoken_url = \n'],
    ['an S3 endpoint', '[a]\ntype = s3\nprovider = Minio\nendpoint = http://minio.example:9000\n'],
    ['Google credentials', account({ type: 'service_account', token_uri: googleUri('/token') })],
    ['credentials without token_uri', account({ type: 'service_account' })],
  ])('keeps %s', (_name, raw) => {
    expect(parseRcloneSection(raw)).toMatchObject({ ok: true });
  });

  it('allows env_auth = false, as rclone config writes it', () => {
    expect(parseRcloneSection('[a]\ntype = s3\nenv_auth = false\n')).toMatchObject({ ok: true });
  });
});

describe('normalizeCloudPath', () => {
  it('trims slashes and spaces', () => {
    expect(normalizeCloudPath('/spuntino-backup/ casa /')).toBe('spuntino-backup/casa');
    expect(normalizeCloudPath('a\\b')).toBe('a/b');
  });

  it.each(['', '/', '../x', 'a/../b', 'a/./b', '-x', 'a/$b', 'x'.repeat(201)])('refuses %j', (raw) => {
    expect(normalizeCloudPath(raw)).toBeNull();
  });
});

describe('backupDestinationRequest (cloud)', () => {
  it('normalizes the path and keeps a null config', () => {
    const r = backupDestinationRequest.parse({ kind: 'cloud', name: 'R2', enabled: true, config: null, path: '/b/c/' });
    expect(r).toMatchObject({ kind: 'cloud', config: null, path: 'b/c' });
  });

  it('puts the parser error on the config field', () => {
    const r = backupDestinationRequest.safeParse({
      kind: 'cloud',
      name: 'R2',
      enabled: true,
      config: '[x]\ntype = local\n',
      path: 'b',
    });
    expect(r.success).toBe(false);
    if (!r.success)
      expect(r.error.issues[0]).toMatchObject({ path: ['config'], message: 'admin.errors.cloud_backend' });
  });
});
