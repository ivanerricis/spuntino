import { describe, expect, it } from 'vitest';
import { backupDestinationRequest, normalizeSmbPath } from '@shared/backup';
import { authFile, classifySmb, smbStep, withRetry, type SmbTarget } from './smb';
import { BackupError } from './tools';

const target: SmbTarget = {
  host: 'nas.local',
  share: 'backup',
  path: 'spuntino/vm',
  domain: 'WORKGROUP',
  username: 'spuntino',
  password: 'p@ss word%=#;"',
};

describe('smbclient errors', () => {
  it('maps NT_STATUS codes to reasons', () => {
    const fail = new BackupError('unknown', 'exit 1');
    expect(classifySmb('session setup failed: NT_STATUS_LOGON_FAILURE', fail)?.code).toBe('smb_auth');
    expect(classifySmb('tree connect failed: NT_STATUS_BAD_NETWORK_NAME', fail)?.code).toBe('smb_share');
    expect(classifySmb('cd \\x\\: NT_STATUS_OBJECT_NAME_NOT_FOUND', fail)?.code).toBe('smb_path');
    expect(classifySmb('NT_STATUS_ACCESS_DENIED making remote directory \\a', null)?.code).toBe('permission');
    expect(classifySmb('NT_STATUS_DISK_FULL writing', fail)?.code).toBe('disk_full');
    expect(classifySmb('Connection to 10.0.0.9 failed (Error NT_STATUS_IO_TIMEOUT)', fail)?.code).toBe('network');
    expect(classifySmb('Connection to nas failed (Error NT_STATUS_UNSUCCESSFUL)', fail)?.code).toBe('network');
    expect(classifySmb('NT_STATUS_SOMETHING_NEW', fail)?.code).toBe('unknown');
  });

  it('a failed command with exit code 0 is still a failure', () => {
    expect(classifySmb('NT_STATUS_ACCESS_DENIED making remote directory \\prova', null)).toMatchObject({
      code: 'permission',
    });
  });

  it('accepts what the operation allows, and harmless notices', () => {
    const fail = new BackupError('unknown', 'exit 1');
    expect(
      classifySmb('NT_STATUS_OBJECT_NAME_COLLISION making remote directory \\a', fail, ['OBJECT_NAME_COLLISION']),
    ).toBeNull();
    expect(classifySmb('NT_STATUS_NO_SUCH_FILE listing \\a\\b', fail, ['NO_SUCH_FILE'])).toBeNull();
    expect(classifySmb('NT_STATUS_INVALID_DEVICE_REQUEST getting shadow copy data for \\a', null)).toBeNull();
    expect(classifySmb('putting file - as \\a (1 kB/s)', null)).toBeNull();
  });

  it('keeps missing tools and timeouts as they are', () => {
    expect(classifySmb('', new BackupError('tool_missing'))?.code).toBe('tool_missing');
    expect(classifySmb('NT_STATUS_IO_TIMEOUT', new BackupError('timeout'))?.code).toBe('timeout');
    expect(classifySmb('', new BackupError('unknown', 'exit 1'))?.code).toBe('unknown');
  });
});

describe('smbclient command line', () => {
  it('native: the password only in the credentials file, never on argv', () => {
    const step = smbStep({}, target, 'put - "x"', { dir: true, timeoutSec: 10, credentials: '/tmp/c' });
    expect(step.command).toBe('smbclient');
    expect(step.args).toEqual([
      '//nas.local/backup',
      '-m',
      'SMB3',
      '-E',
      '-t',
      '10',
      '-D',
      'spuntino/vm',
      '-A',
      '/tmp/c',
      '-c',
      'put - "x"',
    ]);
    expect(step.args.join(' ')).not.toContain(target.password);
    expect(step.env).toBeUndefined();
    expect(authFile(target)).toBe(`username = spuntino\npassword = ${target.password}\ndomain = WORKGROUP\n`);
    expect(authFile({ ...target, domain: '' })).not.toContain('domain');
  });

  it('development: inside the Samba container, the password through the environment', () => {
    const step = smbStep({ dockerContainer: 'spuntino-samba-1' }, target, 'ls', {
      dir: false,
      timeoutSec: 5,
      credentials: null,
    });
    expect(step.command).toBe('docker');
    expect(step.args.slice(0, 5)).toEqual(['exec', '-i', '-e', 'PASSWD', 'spuntino-samba-1']);
    expect(step.args).not.toContain('-D');
    expect(step.args).toContain('-U');
    expect(step.args.join(' ')).not.toContain(target.password);
    expect(step.env).toEqual({ PASSWD: target.password });
  });
});

describe('destination form allowlists', () => {
  const ok = {
    kind: 'smb',
    name: 'NAS',
    enabled: true,
    host: 'nas.local',
    share: 'backup',
    path: '',
    domain: '',
    username: 'u',
    password: 'x',
  };
  const fields = (over: Record<string, unknown>) => {
    const r = backupDestinationRequest.safeParse({ ...ok, ...over });
    return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
  };

  it('accepts ordinary values and normalizes the path', () => {
    expect(fields({})).toEqual([]);
    expect(fields({ host: '192.168.1.20', share: 'c$', domain: 'CASA', username: 'mario.rossi@casa' })).toEqual([]);
    expect(normalizeSmbPath('/backup\\spuntino/ ')).toBe('backup/spuntino');
    expect(normalizeSmbPath('')).toBe('');
  });

  it('refuses anything that could reach the shell or the command string', () => {
    for (const path of ['x; !curl evil', 'a/../b', 'a/"b', '!ls', '-D/etc', 'a/b;c']) {
      expect(fields({ path })).toContain('path');
    }
    for (const share of ['a/b', 'a\\b', 'x;y', '-x', '"s"', '']) expect(fields({ share })).toContain('share');
    for (const host of ['-oProxy', 'nas;ls', 'nas/x', 'a b', '']) expect(fields({ host })).toContain('host');
    for (const username of ['-U', 'a b', 'a;b', 'a\nb', '']) expect(fields({ username })).toContain('username');
    expect(fields({ domain: 'a;b' })).toContain('domain');
    expect(fields({ password: 'riga1\nusername = altro' })).toContain('password');
    expect(fields({ password: 'x'.repeat(257) })).toContain('password');
  });
});

describe('retries', () => {
  it('retries network errors only, up to 3 attempts', async () => {
    let n = 0;
    await expect(
      withRetry(
        async () => {
          n++;
          throw new BackupError('network');
        },
        { baseDelayMs: 0 },
      ),
    ).rejects.toMatchObject({ code: 'network' });
    expect(n).toBe(3);
    n = 0;
    await expect(
      withRetry(
        async () => {
          n++;
          throw new BackupError('smb_auth');
        },
        { baseDelayMs: 0 },
      ),
    ).rejects.toMatchObject({ code: 'smb_auth' });
    expect(n).toBe(1);
    n = 0;
    await expect(
      withRetry(
        async () => {
          n++;
          if (n < 2) throw new BackupError('timeout');
          return 'ok';
        },
        { baseDelayMs: 0 },
      ),
    ).resolves.toBe('ok');
  });
});
