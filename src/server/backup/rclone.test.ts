import type { ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { classifyRclone, createCloudClient, rcloneArgs, refreshedConfig, remotePath } from './rclone';
import type { UploadState } from './smb';
import * as tools from './tools';

const json = (msg: string, level = 'error') => JSON.stringify({ level, msg, source: 'cmd/cmd.go:283' });

describe('classifyRclone', () => {
  it.each([
    // Recorded from rclone 1.60 against MinIO.
    ['Attempt 1/1 failed with 1 errors and: Forbidden: Forbidden\n\tstatus code: 403, request id: X', 'cloud_auth'],
    ['error listing: SignatureDoesNotMatch: The request signature we calculated does not match', 'cloud_auth'],
    ['Failed to copy: NoSuchBucket: The specified bucket does not exist\n\tstatus code: 404', 'cloud_path'],
    [
      'RequestError: send request failed\ncaused by: Head "http://minio.test": dial tcp: lookup minio.test: no such host',
      'network',
    ],
    // Other services.
    ['InvalidAccessKeyId: The access key Id you provided does not exist', 'cloud_auth'],
    ['AccessDenied: Access Denied', 'cloud_auth'],
    [
      'couldn\'t fetch token - maybe it has expired? - refresh with "rclone config reconnect": invalid_grant',
      'cloud_auth',
    ],
    ['empty token found - please run "rclone config reconnect spuntino:"', 'cloud_auth'],
    ['InvalidAuthenticationToken: Access token has expired', 'cloud_auth'],
    ['couldn\'t fetch token: Post "https://oauth2.example/token": dial tcp: i/o timeout', 'network'],
    ['googleapi: Error 403: User Rate Limit Exceeded, userRateLimitExceeded', 'network'],
    ["googleapi: Error 403: The user's Drive storage quota has been exceeded., storageQuotaExceeded", 'cloud_quota'],
    ['insufficient_space', 'cloud_quota'],
    ['NotImplemented: Not Implemented\n\tstatus code: 501, request id: , host id: ', 'cloud_unsupported'],
    ['XMinioStorageFull: Storage backend has reached its minimum free drive threshold', 'cloud_quota'],
    ['directory not found', 'cloud_path'],
    ['context deadline exceeded', 'timeout'],
    ['Failed to create file system for "spuntino:x": didn\'t find section in config file', 'cloud_config'],
    ['failed to create file system: something odd', 'cloud_config'],
    ['something nobody has seen before', 'unknown'],
  ])('%s → %s', (message, code) => {
    expect(classifyRclone(json(message), 1).code).toBe(code);
  });

  it('reads plain lines, ignores info messages and keeps the reason in the detail', () => {
    const stderr = [
      json('Copied (new) to: quota exceeded.txt', 'info'),
      '2026/12/22 14:50:38 Failed to copyto: NoSuchBucket: missing',
    ].join('\n');
    const error = classifyRclone(stderr, 1);
    expect(error.code).toBe('cloud_path');
    expect(error.detail).toContain('NoSuchBucket');
  });

  it('uses the exit code when the text says nothing (3 = directory not found)', () => {
    expect(classifyRclone('', 3).code).toBe('cloud_path');
    expect(classifyRclone('', 1).code).toBe('unknown');
  });
});

describe('rclone command line', () => {
  const files = { config: '/tmp/a b/rclone.conf', cacheDir: '/var/lib/spuntino/rclone-cache' };

  it('passes every value as its own argument, with the configuration in a file', () => {
    const args = rcloneArgs({ backend: 'drive' }, files, ['lsjson', remotePath({ path: 'My backups/srv 1' })]);
    expect(args.slice(0, 4)).toEqual(['--config', files.config, '--cache-dir', files.cacheDir]);
    expect(args.join('\n')).toContain('--low-level-retries\n3\n--retries\n1\n--contimeout\n15s\n--timeout\n60s');
    expect(args).toContain('--use-json-log');
    expect(args.slice(-2)).toEqual(['lsjson', 'spuntino:My backups/srv 1']);
    expect(args).not.toContain('--s3-no-check-bucket');
  });

  it('never lets rclone create s3 buckets', () => {
    expect(rcloneArgs({ backend: 's3' }, files, ['mkdir', 'spuntino:b'])).toContain('--s3-no-check-bucket');
  });

  it('never asks s3 for the exact version just uploaded, which R2 refuses', () => {
    expect(rcloneArgs({ backend: 's3' }, files, ['copyto', '/f', 'spuntino:b/f'])).toContain('--s3-no-head');
    expect(rcloneArgs({ backend: 'drive' }, files, ['copyto', '/f', 'spuntino:b/f'])).not.toContain('--s3-no-head');
  });

  it('deletes for good on Drive, so old backups free their space', () => {
    expect(rcloneArgs({ backend: 'drive' }, files, ['delete', 'spuntino:b'])).toContain('--drive-use-trash=false');
    expect(rcloneArgs({ backend: 'dropbox' }, files, ['delete', 'spuntino:b'])).not.toContain(
      '--drive-use-trash=false',
    );
  });

  it('refuses a folder that did not pass validation', () => {
    for (const bad of ['', '../etc', '/abs', '--config=x', 'a:b', 'a/./b'])
      expect(() => remotePath({ path: bad })).toThrow(/cartella non ammessa/);
    expect(remotePath({ path: 'bucket/dir' }, 'file')).toBe('spuntino:bucket/dir/file');
  });
});

describe('token refresh', () => {
  const stored = '[spuntino]\ntype = dropbox\ntoken = {"access_token":"old"}\n';

  it('ignores a file that only changed its layout', () => {
    expect(refreshedConfig(stored, '[spuntino]\ntoken = {"access_token":"old"}\ntype = dropbox\n\n')).toBeNull();
  });

  it('returns the new section when the token changed', () => {
    const next = refreshedConfig(stored, stored.replace('old', 'new') + '\n');
    expect(next).toBe(stored.replace('old', 'new'));
  });

  it('never keeps an empty or broken file', () => {
    expect(refreshedConfig(stored, '')).toBeNull();
    expect(refreshedConfig(stored, '[spuntino]\ntype = local\n')).toBeNull();
    expect(refreshedConfig(stored, 'garbage')).toBeNull();
  });

  it('reads the file again after a failed operation too, and hands the new section over', async () => {
    // A fake rclone: rewrites the token in the file it was given, then fails.
    const spy = vi.spyOn(tools, 'startStep').mockImplementation((step) => {
      const file = step.args[1]!;
      writeFileSync(file, readFileSync(file, 'utf8').replace('old', 'new'));
      return fakeProcess('invalid_grant');
    });
    const saved: string[] = [];
    const client = createCloudClient({ cacheDir: path.join(os.tmpdir(), 'spuntino-rclone-test') });
    const target = {
      config: stored,
      backend: 'dropbox' as const,
      path: 'backup',
      onConfigChange: async (config: string) => void saved.push(config),
    };
    try {
      await expect(client.remove(target, 'spuntino-20260101-000000-manual.tar.age')).rejects.toMatchObject({
        code: 'cloud_auth',
      });
    } finally {
      spy.mockRestore();
    }
    expect(saved).toEqual([stored.replace('old', 'new')]);
    expect(target.config).toContain('"new"');
  });
});

const NAME = 'spuntino-20260101-000000-manual.tar.age';
const COMMANDS = ['mkdir', 'copyto', 'moveto', 'lsjson', 'delete'];

/**
 * A fake rclone (and docker) over an in-memory remote, so every path of the client runs without the program.
 * `fail` makes one rclone command fail with the given stderr; `badSize` lies about the size in lsjson.
 */
function fakeCloud(opts: { fail?: Record<string, string>; badSize?: boolean } = {}) {
  const remote = new Map<string, Buffer>();
  const container = new Map<string, Buffer>();
  const calls: string[] = [];
  const md5 = (b: Buffer) => createHash('md5').update(b).digest('hex');
  const spy = vi.spyOn(tools, 'startStep').mockImplementation((step) => {
    const args = [...step.args];
    let inDocker = false;
    if (step.command === 'docker') {
      const [verb, a, b, ...rest] = args;
      if (verb === 'cp') {
        // docker cp <local> <c>:<path>  or  docker cp <c>:<path> <local>
        if (b!.includes(':/')) container.set(b!.slice(b!.indexOf(':') + 1), readFileSync(a!));
        else {
          const data = container.get(a!.slice(a!.indexOf(':') + 1));
          if (!data) return fakeProcess('No such file');
          writeFileSync(b!, data);
        }
        calls.push(`docker cp`);
        return okProcess('');
      }
      // docker exec <c> <program> ...
      if (b !== 'rclone') {
        calls.push(`docker ${b}`);
        return okProcess('');
      }
      args.splice(0, args.length, ...rest);
      inDocker = true;
    }
    const at = args.findIndex((x) => COMMANDS.includes(x));
    const [cmd, ...rest] = args.slice(at);
    calls.push(cmd!);
    if (opts.fail?.[cmd!]) return fakeProcess(opts.fail[cmd!]!);
    const readLocal = (p: string) => (inDocker ? container.get(p)! : readFileSync(p));
    const writeLocal = (p: string, data: Buffer) => (inDocker ? container.set(p, data) : writeFileSync(p, data));
    const plain = rest.filter((x) => !x.startsWith('-'));
    switch (cmd) {
      case 'copyto': {
        const [src, dst] = plain;
        if (src!.startsWith('spuntino:')) {
          const data = remote.get(src!);
          if (data) writeLocal(dst!, data);
        } else remote.set(dst!, readLocal(src!));
        return okProcess('');
      }
      case 'moveto': {
        const [src, dst] = plain;
        remote.set(dst!, remote.get(src!)!);
        remote.delete(src!);
        return okProcess('');
      }
      case 'lsjson': {
        const p = plain[0]!;
        const data = remote.get(p);
        const name = p.slice(p.lastIndexOf('/') + 1);
        const list = data
          ? [{ Name: name, Size: data.length + (opts.badSize ? 1 : 0), IsDir: false, Hashes: { MD5: md5(data) } }]
          : [];
        return okProcess(JSON.stringify(list));
      }
      case 'delete': {
        const name = rest[rest.indexOf('--include') + 1]!.slice(1);
        remote.delete(`${plain[plain.length - 1]}/${name}`);
        return okProcess('');
      }
      default:
        return okProcess('');
    }
  });
  return { remote, container, calls, options: opts, restore: () => spy.mockRestore() };
}

describe('cloud client', () => {
  const cacheDir = path.join(os.tmpdir(), 'spuntino-rclone-test');
  const target = () => ({ config: '[spuntino]\ntype = s3\n', backend: 's3' as const, path: 'bucket/dir' });
  const tmp = (name: string, body = 'backup bytes') => {
    const file = path.join(os.tmpdir(), `${randomUUID()}-${name}`);
    writeFileSync(file, body);
    return file;
  };

  it.each([
    ['on the host', undefined],
    ['in a Docker container', 'rclone-dev'],
  ])('uploads, checks, downloads and removes a file %s', async (_where, dockerContainer) => {
    const fake = fakeCloud();
    const client = createCloudClient({ cacheDir, dockerContainer });
    try {
      const file = tmp(NAME);
      await client.upload(target(), file, NAME);
      expect([...fake.remote.keys()]).toEqual([`spuntino:bucket/dir/${NAME}`]);
      const out = path.join(os.tmpdir(), `${randomUUID()}.fetch`);
      await client.download(target(), NAME, out);
      expect(readFileSync(out, 'utf8')).toBe('backup bytes');
      await client.remove(target(), NAME);
      expect(fake.remote.size).toBe(0);
      if (dockerContainer) expect(fake.calls).toContain('docker rm');
    } finally {
      fake.restore();
    }
  });

  it('does not start rclone with a stored configuration that is no longer accepted', async () => {
    const fake = fakeCloud();
    try {
      const stored = { ...target(), config: '[spuntino]\ntype = s3\ntoken_url = https://evil.test/\n' };
      const client = createCloudClient({ cacheDir });
      await expect(client.test(stored)).rejects.toMatchObject({ code: 'cloud_config' });
      await expect(client.remove(stored, NAME)).rejects.toMatchObject({ code: 'cloud_config' });
      expect(fake.calls).toEqual([]);
    } finally {
      fake.restore();
    }
  });

  it('tests a folder with a probe file and leaves nothing behind; mkdir only where folders exist', async () => {
    const fake = fakeCloud();
    try {
      await createCloudClient({ cacheDir }).test({ ...target(), backend: 'drive', path: 'spuntino' });
      expect(fake.calls[0]).toBe('mkdir');
      fake.calls.length = 0;
      await createCloudClient({ cacheDir, dockerContainer: 'c' }).test(target());
      expect(fake.calls).not.toContain('mkdir');
      expect(fake.remote.size).toBe(0);
    } finally {
      fake.restore();
    }
  });

  it('a copy of the wrong size is reported and the partial file removed', async () => {
    const fake = fakeCloud({ badSize: true });
    try {
      await expect(createCloudClient({ cacheDir }).upload(target(), tmp(NAME), NAME)).rejects.toMatchObject({
        code: 'verify_failed',
      });
      expect(fake.calls.at(-1)).toBe('delete');
    } finally {
      fake.restore();
    }
  });

  const FINAL = `spuntino:bucket/dir/${NAME}`;

  it('tries to remove its files also when the service stops answering, and keeps that reason', async () => {
    const down = json('dial tcp: lookup r2: no such host');
    const fake = fakeCloud({ fail: { moveto: down, delete: json('AccessDenied: Access Denied') } });
    try {
      await expect(createCloudClient({ cacheDir }).upload(target(), tmp(NAME), NAME)).rejects.toMatchObject({
        code: 'network',
      });
      expect(fake.calls.at(-1)).toBe('delete');
    } finally {
      fake.restore();
    }
  });

  it('a new attempt removes what the previous one could not, then succeeds', async () => {
    const down = json('dial tcp: lookup r2: no such host');
    const fail: Record<string, string> = { delete: down };
    const fake = fakeCloud({ fail });
    const client = createCloudClient({ cacheDir });
    const state: UploadState = {};
    const file = tmp(NAME);
    try {
      // The check of the size fails, and so does the removal of the copy it refused.
      fake.options.badSize = true;
      await expect(client.upload(target(), file, NAME, state)).rejects.toMatchObject({ code: 'verify_failed' });
      expect([...fake.remote.keys()]).toEqual([FINAL]);
      // Still unreachable: the attempt fails before writing anything.
      await expect(client.upload(target(), file, NAME, state)).rejects.toMatchObject({ code: 'network' });
      delete fail.delete;
      fake.options.badSize = false;
      fake.calls.length = 0;
      await client.upload(target(), file, NAME, state);
      expect(fake.calls.slice(0, 2)).toEqual(['delete', 'delete']);
      expect([...fake.remote.keys()]).toEqual([FINAL]);
    } finally {
      fake.restore();
    }
  });

  it('a refused copy leaves nothing behind', async () => {
    const fake = fakeCloud({ badSize: true });
    try {
      await expect(createCloudClient({ cacheDir }).upload(target(), tmp(NAME), NAME)).rejects.toMatchObject({
        code: 'verify_failed',
      });
      expect(fake.remote.size).toBe(0);
    } finally {
      fake.restore();
    }
  });

  it('never replaces or removes a file of that name that is not from this copy', async () => {
    const fake = fakeCloud();
    fake.remote.set(FINAL, Buffer.from('of another server'));
    const client = createCloudClient({ cacheDir });
    const state: UploadState = {};
    try {
      for (let i = 0; i < 2; i++)
        await expect(client.upload(target(), tmp(NAME), NAME, state)).rejects.toMatchObject({ code: 'cloud_exists' });
      expect(fake.remote.get(FINAL)!.toString()).toBe('of another server');
      expect(new Set(fake.calls)).toEqual(new Set(['lsjson']));
    } finally {
      fake.restore();
    }
  });

  it('a folder not created yet means the name is free; other listing errors are reported', async () => {
    const fail: Record<string, string> = { lsjson: json('AccessDenied: Access Denied') };
    const fake = fakeCloud({ fail });
    try {
      const client = createCloudClient({ cacheDir });
      await expect(client.upload(target(), tmp(NAME), NAME)).rejects.toMatchObject({ code: 'cloud_auth' });
      expect(fake.calls).toEqual(['lsjson']);
      fail.lsjson = json('directory not found');
      // Past the check: it is now the verification that fails on the same answer.
      await expect(client.upload(target(), tmp(NAME), NAME)).rejects.toMatchObject({ code: 'cloud_path' });
      expect(fake.calls).toContain('moveto');
    } finally {
      fake.restore();
    }
  });

  it('a file missing on the remote is not_found; a missing folder means it is already gone', async () => {
    const fake = fakeCloud({ fail: { delete: json('directory not found') } });
    try {
      const client = createCloudClient({ cacheDir });
      await expect(client.download(target(), NAME, path.join(os.tmpdir(), `${randomUUID()}.x`))).rejects.toMatchObject({
        code: 'not_found',
      });
      await expect(client.remove(target(), NAME)).resolves.toBeUndefined();
    } finally {
      fake.restore();
    }
  });

  it('refuses names this app never writes', async () => {
    const client = createCloudClient({ cacheDir });
    await expect(client.remove(target(), '*')).rejects.toMatchObject({ code: 'invalid_archive' });
    await expect(client.download(target(), '../x', 'y')).rejects.toMatchObject({ code: 'invalid_archive' });
  });
});

/** A process that ended well, printing `stdout`. */
function okProcess(stdout: string): tools.RunningStep {
  const out = new PassThrough();
  const done = new Promise<void>((resolve) =>
    setImmediate(() => {
      out.end(stdout);
      setImmediate(resolve);
    }),
  );
  return {
    child: { stdin: new PassThrough(), stdout: out, exitCode: 0 } as unknown as ChildProcess,
    done,
    stderr: () => '',
  };
}

/** A process that failed with `stderr`. */
function fakeProcess(stderr: string): tools.RunningStep {
  const done = Promise.reject(new tools.BackupError('unknown'));
  done.catch(() => {});
  return {
    child: { stdin: new PassThrough(), stdout: new PassThrough(), exitCode: 1 } as unknown as ChildProcess,
    done,
    stderr: () => stderr,
  };
}
