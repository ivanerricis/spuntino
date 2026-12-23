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
    expect(() => loadConfig({ APP_BASE_URL: 'non-un-url' })).toThrow(ConfigError);
    expect(() => loadConfig({ APP_BASE_URL: 'https://x.test/app' })).toThrow(/solo origine/);
  });

  it('requires https in production', () => {
    expect(() => loadConfig({ APP_BASE_URL: 'http://x.test', NODE_ENV: 'production' })).toThrow(/https/);
    expect(
      loadConfig({
        APP_BASE_URL: 'https://x.test',
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres:///x',
        APP_SECRET_KEY: 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=',
      }).isProduction,
    ).toBe(true);
  });

  it('requires a 32-byte APP_SECRET_KEY when a database is configured', () => {
    const db = { APP_BASE_URL: 'https://x.test', DATABASE_URL: 'postgres:///x' };
    expect(() => loadConfig(db)).toThrow(/APP_SECRET_KEY/);
    expect(() => loadConfig({ ...db, APP_SECRET_KEY: Buffer.alloc(16).toString('base64') })).toThrow(/32 byte/);
    expect(loadConfig({ ...db, APP_SECRET_KEY: Buffer.alloc(32).toString('base64') }).HIBP_ENABLED).toBe(true);
    expect(loadConfig({ APP_BASE_URL: 'https://x.test', HIBP_ENABLED: 'false' }).HIBP_ENABLED).toBe(false);
  });

  it('runs rclone in a Docker container only in development, with a safe container name', () => {
    const prod = {
      APP_BASE_URL: 'https://x.test',
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres:///x',
      APP_SECRET_KEY: 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=',
    };
    expect(() => loadConfig({ ...prod, RCLONE_TOOLS_DOCKER: 'spuntino-rclone-1' })).toThrow(/RCLONE_TOOLS_DOCKER/);
    expect(() => loadConfig({ APP_BASE_URL: 'https://x.test', RCLONE_TOOLS_DOCKER: '-x' })).toThrow(ConfigError);
    expect(
      loadConfig({ APP_BASE_URL: 'https://x.test', RCLONE_TOOLS_DOCKER: 'spuntino-rclone-1' }).RCLONE_TOOLS_DOCKER,
    ).toBe('spuntino-rclone-1');
  });

  it('requires DATABASE_URL in production only', () => {
    expect(() => loadConfig({ APP_BASE_URL: 'https://x.test', NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
    expect(loadConfig({ APP_BASE_URL: 'https://x.test' }).DATABASE_URL).toBeUndefined();
  });

  it('refuses a malformed DATABASE_URL without repeating it', () => {
    const env = { ...base, APP_SECRET_KEY: Buffer.alloc(32).toString('base64') };
    for (const url of ['spuntino', 'mysql://localhost/x', 'postgres://u:s3cret/x@localhost/spuntino']) {
      expect(() => loadConfig({ ...env, DATABASE_URL: url })).toThrow(/DATABASE_URL non valida/);
      expect(() => loadConfig({ ...env, DATABASE_URL: url })).not.toThrow(/s3cret|mysql/);
    }
    for (const url of ['postgresql://localhost/x', 'postgres:///spuntino?host=/run/postgresql'])
      expect(loadConfig({ ...env, DATABASE_URL: url }).DATABASE_URL).toBe(url);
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
