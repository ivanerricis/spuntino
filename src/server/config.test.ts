import { describe, expect, it } from 'vitest';
import { absoluteUrl, ConfigError, loadConfig } from './config';

const base = { APP_BASE_URL: 'https://spuntino.example' };

describe('loadConfig', () => {
  it('applies safe defaults', () => {
    const c = loadConfig(base);
    expect(c.HOST).toBe('127.0.0.1');
    expect(c.PORT).toBe(3000);
    expect(c.TRUST_PROXY).toBe('none');
    expect(c.origin).toBe('https://spuntino.example');
  });

  it('requires APP_BASE_URL', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
  });

  it('rejects non-http URLs and URLs with a path', () => {
    expect(() => loadConfig({ APP_BASE_URL: 'ftp://x.test' })).toThrow(ConfigError);
    expect(() => loadConfig({ APP_BASE_URL: 'https://x.test/app' })).toThrow(/solo origine/);
  });

  it('requires https in production', () => {
    expect(() => loadConfig({ APP_BASE_URL: 'http://x.test', NODE_ENV: 'production' })).toThrow(/https/);
    expect(
      loadConfig({ APP_BASE_URL: 'https://x.test', NODE_ENV: 'production', DATABASE_URL: 'postgres:///x' })
        .isProduction,
    ).toBe(true);
  });

  it('requires DATABASE_URL in production only', () => {
    expect(() => loadConfig({ APP_BASE_URL: 'https://x.test', NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
    expect(loadConfig({ APP_BASE_URL: 'https://x.test' }).DATABASE_URL).toBeUndefined();
  });

  it('strips the trailing slash', () => {
    expect(loadConfig({ APP_BASE_URL: 'https://x.test/' }).APP_BASE_URL).toBe('https://x.test');
  });

  it('rejects an invalid port and proxy mode', () => {
    expect(() => loadConfig({ ...base, PORT: '70000' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, TRUST_PROXY: 'everyone' })).toThrow(ConfigError);
  });
});

describe('absoluteUrl', () => {
  it('builds links on the configured domain only', () => {
    const a = loadConfig(base);
    const b = loadConfig({ APP_BASE_URL: 'https://nuovo-dominio.example' });
    expect(absoluteUrl(a, '/luoghi/1')).toBe('https://spuntino.example/luoghi/1');
    expect(absoluteUrl(b, 'luoghi/1')).toBe('https://nuovo-dominio.example/luoghi/1');
  });
});
