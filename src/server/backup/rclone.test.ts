import type { ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { classifyRclone, createCloudClient, rcloneArgs, refreshedConfig, remotePath } from './rclone';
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

/** A process that failed with `stderr`. */
function fakeProcess(stderr: string): tools.RunningStep {
  const done = Promise.reject(new tools.BackupError('unknown'));
  done.catch(() => {});
  return {
    child: { stdin: new PassThrough(), stdout: new PassThrough(), exitCode: 1 } as unknown as ChildProcess,
    done,
    stderr: () => stderr,
    exitOrder: () => 1,
  };
}
