import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from './logger';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(String(chunk));
      cb();
    },
  });
  return { lines, logger: createLogger('info', stream) };
}

describe('logger redaction', () => {
  it('never writes passwords, 2FA codes, tokens, SMB or cloud secrets', () => {
    const { lines, logger } = capture();
    logger.info(
      {
        password: 'hunter2-segreta',
        body: { totp: '123456', totpCode: '999111', recoveryCode: 'ABCD-EFGH', smbPassword: 'nas-pass' },
        req: { headers: { cookie: '__Host-session=abc', authorization: 'Bearer xyz' } },
        token: 'tok-123',
        config: '[r] token = rclone-token',
        destination: { config: 'secret_access_key = s3-secret' },
        pass: 'smtp-top',
        auth: { pass: 'smtp-auth' },
        options: { auth: { pass: 'smtp-nested' } },
      },
      'test',
    );
    const out = lines.join('');
    for (const secret of [
      'hunter2-segreta',
      '123456',
      'ABCD-EFGH',
      'nas-pass',
      '__Host-session=abc',
      'Bearer xyz',
      'tok-123',
      'rclone-token',
      's3-secret',
      'smtp-top',
      'smtp-auth',
      'smtp-nested',
    ]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('[redacted]');
  });

  it('keeps error codes visible for debugging', () => {
    const { lines, logger } = capture();
    const err = Object.assign(new Error('duplicate key'), { code: '23505' });
    logger.error({ err, body: { totpCode: '654321' } }, 'db error');
    const out = lines.join('');
    expect(out).toContain('23505');
    expect(out).not.toContain('654321');
  });
});
