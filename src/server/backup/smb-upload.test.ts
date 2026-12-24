import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSmbClient, smbTimeoutSec, withRetry, type SmbTarget, type UploadState } from './smb';
import * as tools from './tools';

const target: SmbTarget = { host: 'nas.local', share: 'b', path: '', domain: '', username: 'u', password: 'p' };
const NAME = 'spuntino-20261215-033000-manual.tar.age';
const BODY = 'backup bytes';
const SHA = createHash('sha256').update(BODY).digest('hex');
const file = path.join(os.tmpdir(), `spuntino-smb-upload-${process.pid}`);
writeFileSync(file, BODY);

/** One failure of one command: before it does anything, or after it did (the answer is lost). */
type Fault = { command: string; code?: 'network' | 'timeout'; after?: boolean };

/** A share in memory behind a fake smbclient, with the statuses the real one reports. */
function fakeShare(faults: Fault[] = [], files = new Map<string, string>()) {
  const commands: string[] = [];
  const status = (name: string) => new tools.BackupError('smb_path', `NT_STATUS_${name}`);
  vi.spyOn(tools, 'runPipeline').mockImplementation(async (steps, options) => {
    const line = steps[0]!.step.args.at(-1)!;
    const [command] = line.split(' ');
    const names = [...line.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    commands.push(line);
    const at = faults.findIndex((f) => f.command === command);
    const fault = at < 0 ? undefined : faults.splice(at, 1)[0]!;
    const fail = () => {
      if (fault) throw new tools.BackupError(fault.code ?? 'network', 'NT_STATUS_IO_TIMEOUT');
    };
    if (!fault?.after) fail();
    const [first, second] = names;
    if (command === 'put') {
      let body = '';
      for await (const chunk of options.input as Readable) body += String(chunk);
      files.set(first!, body);
    } else if (command === 'rename') {
      if (!files.has(first!)) throw status('OBJECT_NAME_NOT_FOUND');
      if (files.has(second!)) throw new tools.BackupError('unknown', 'NT_STATUS_OBJECT_NAME_COLLISION');
      files.set(second!, files.get(first!)!);
      files.delete(first!);
    } else if (command === 'get') {
      if (!files.has(first!)) throw status('OBJECT_NAME_NOT_FOUND');
      await new Promise<void>((done) => options.output!.end(files.get(first!), () => done()));
    } else if (command === 'del') {
      if (!files.delete(first!)) throw status('NO_SUCH_FILE');
    }
    fail();
    return '';
  });
  return { files, commands };
}

const upload = (state: UploadState = {}, sha = SHA) => createSmbClient().upload(target, file, NAME, sha, state);
const retried = () => {
  const state: UploadState = {};
  return withRetry(() => upload(state), { baseDelayMs: 0 });
};

afterEach(() => void vi.restoreAllMocks());

describe('SMB upload and its leftovers', () => {
  it.each<[string, Fault[]]>([
    ['the put is cut', [{ command: 'put', after: true }]],
    ['the rename does not happen', [{ command: 'rename' }]],
    ['the rename answer is lost', [{ command: 'rename', after: true, code: 'timeout' }]],
    ['the read-back is cut', [{ command: 'get' }]],
    // The cleanup cannot reach the NAS either: the next attempt has to do it.
    ['the read-back and the cleanup are cut', [{ command: 'get' }, { command: 'del' }]],
    ['the rename answer is lost and the NAS is gone', [{ command: 'rename', after: true }, { command: 'del' }]],
  ])('%s: the next attempt succeeds', async (_case, faults) => {
    const share = fakeShare(faults);
    await expect(retried()).resolves.toBeUndefined();
    expect([...share.files]).toEqual([[NAME, BODY]]);
  });

  it('a failed verification leaves neither name.part nor the file, and keeps its own error', async () => {
    const share = fakeShare();
    await expect(upload({}, 'another')).rejects.toMatchObject({ code: 'verify_failed' });
    expect(share.files.size).toBe(0);
  });

  it('a cleanup that fails does not replace the reason', async () => {
    fakeShare([{ command: 'del', code: 'timeout' }]);
    await expect(upload({}, 'another')).rejects.toMatchObject({ code: 'verify_failed' });
  });

  it.each<[string, Fault[]]>([
    ['the rename is refused', []],
    ['the rename never gets through', [{ command: 'rename' }]],
    ['the put is cut', [{ command: 'put' }]],
    // name.part is gone, yet nothing was renamed: only the content can tell whose file it is.
    [
      'the rename does not get through and the removal answer is lost',
      [{ command: 'rename' }, { command: 'del', after: true }],
    ],
  ])('never removes a file of that name that is not from this copy, when %s', async (_case, faults) => {
    const share = fakeShare(faults, new Map([[NAME, 'of another server']]));
    await expect(retried()).rejects.toMatchObject({ code: 'unknown' });
    expect([...share.files]).toEqual([[NAME, 'of another server']]);
    expect(share.commands).not.toContain(`del "${NAME}"`);
  });
});

describe('smbclient time limit', () => {
  it('ends before the limit of the process, and never waits an hour on a silent NAS', () => {
    for (const ms of [4000, 10_000, 15_000, 60_000]) expect(smbTimeoutSec(ms) * 1000).toBeLessThan(ms);
    expect([smbTimeoutSec(10_000), smbTimeoutSec(60_000), smbTimeoutSec(7_200_000)]).toEqual([8, 55, 60]);
    expect(smbTimeoutSec(500)).toBe(1);
  });
});
