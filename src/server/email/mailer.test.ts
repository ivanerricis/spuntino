import { describe, expect, it } from 'vitest';
import { SMTP_TIMEOUT_MS, createSmtpTransport, transportOptions, type SmtpConfig } from './mailer';

const base: SmtpConfig = { host: 'smtp.example.test', port: 587, security: 'starttls', username: null, password: null };

describe('SMTP transport options', () => {
  it.each([
    ['starttls', false, true, false],
    ['tls', true, false, false],
    ['none', false, false, true],
  ] as const)('%s', (security, secure, requireTLS, ignoreTLS) => {
    expect(transportOptions({ ...base, security })).toMatchObject({ secure, requireTLS, ignoreTLS });
  });

  it('logs in only with a username, strips IPv6 brackets and never waits long', () => {
    expect(transportOptions(base).auth).toBeUndefined();
    expect(transportOptions({ ...base, username: 'u', password: 'p' }).auth).toEqual({ user: 'u', pass: 'p' });
    expect(transportOptions({ ...base, username: 'u' }).auth).toEqual({ user: 'u', pass: '' });
    expect(transportOptions({ ...base, host: '[::1]' }).host).toBe('::1');
    expect(transportOptions(base)).toMatchObject({
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  });

  it('builds a real nodemailer transport that reports an unreachable server', async () => {
    const transport = createSmtpTransport(transportOptions({ ...base, host: '127.0.0.1', port: 1, security: 'none' }));
    await expect(
      transport.sendMail({
        from: { name: 'Spuntino', address: 'noreply@example.test' },
        to: 'a@example.test',
        subject: 's',
        text: 't',
        html: '<p>t</p>',
      }),
    ).rejects.toThrow();
    transport.close();
  });
});
