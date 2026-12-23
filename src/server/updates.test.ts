import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from './config';
import { compareVersions, DEFAULT_UPDATE_REPO, releaseUrl, UpdateChecker, type UpdateFetch } from './updates';

const reply =
  (status: number, body: unknown): UpdateFetch =>
  async () => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });

const logger = () => ({ warn: vi.fn() });

describe('compareVersions', () => {
  it('orders versions numerically, pre-releases before their release', () => {
    expect(compareVersions('1.10.0', '1.9.3')).toBeGreaterThan(0);
    expect(compareVersions('v2.0.0', '2.0.0')).toBe(0);
    expect(compareVersions('1.0.0', '1.0.0-rc.2')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-rc.10', '1.0.0-rc.9')).toBeGreaterThan(0);
    expect(compareVersions('0.9.9', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('latest', '1.0.0')).toBeNull();
  });
});

describe('UpdateChecker', () => {
  afterEach(() => vi.useRealTimers());

  it('asks GitHub without saying anything about the installation', async () => {
    const f = vi.fn(reply(200, { tag_name: 'v1.2.0' }));
    const checker = new UpdateChecker({ repo: 'owner/app', currentVersion: '1.1.0', logger: logger(), fetch: f });
    await checker.check();
    expect(f).toHaveBeenCalledOnce();
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://api.github.com/repos/owner/app/releases/latest');
    expect(init?.headers).toEqual({
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'spuntino-update-check',
    });
    expect(checker.available()).toEqual({ version: '1.2.0', url: releaseUrl('owner/app', '1.2.0') });
  });

  it('reports nothing when the latest release is not newer, or there is none', async () => {
    const same = new UpdateChecker({
      repo: 'o/a',
      currentVersion: '1.2.0',
      logger: logger(),
      fetch: reply(200, { tag_name: 'v1.2.0' }),
    });
    await same.check();
    expect(same.available()).toBeNull();
    const none = new UpdateChecker({ repo: 'o/a', currentVersion: '1.2.0', logger: logger(), fetch: reply(404, {}) });
    await none.check();
    expect(none.available()).toBeNull();
  });

  it('keeps the last answer and logs a warning when GitHub fails or answers nonsense', async () => {
    let f: UpdateFetch = reply(200, { tag_name: 'v2.0.0' });
    const log = logger();
    const checker = new UpdateChecker({ repo: 'o/a', currentVersion: '1.0.0', logger: log, fetch: (u, i) => f(u, i) });
    await checker.check();
    f = reply(500, {});
    await checker.check();
    f = reply(200, { tag_name: '<script>' });
    await checker.check();
    f = () => Promise.reject(new Error('offline'));
    await checker.check();
    expect(checker.available()?.version).toBe('2.0.0');
    expect(log.warn).toHaveBeenCalledTimes(3);
  });

  it('says whether the check worked; one asked again within 30 seconds reuses the answer', async () => {
    vi.useFakeTimers();
    let answer: UpdateFetch = reply(500, {});
    const f = vi.fn<UpdateFetch>((u, i) => answer(u, i));
    const checker = new UpdateChecker({ repo: 'o/a', currentVersion: '1.0.0', logger: logger(), fetch: f });
    expect(await checker.refresh()).toBe(false);
    answer = reply(200, { tag_name: 'v1.1.0' });
    expect(await checker.refresh()).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30_000);
    expect(await Promise.all([checker.refresh(), checker.refresh()])).toEqual([true, true]);
    expect(f).toHaveBeenCalledTimes(2);
    expect(checker.available()?.version).toBe('1.1.0');
  });

  it('checks a minute after start, then once a day, and stops', async () => {
    vi.useFakeTimers();
    const f = vi.fn(reply(200, { tag_name: 'v1.0.0' }));
    const checker = new UpdateChecker({ repo: 'o/a', currentVersion: '1.0.0', logger: logger(), fetch: f });
    const stop = checker.start();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(f).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(f).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(48 * 60 * 60 * 1000);
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe('UPDATE_CHECK_REPO', () => {
  const base = { APP_BASE_URL: 'http://localhost:3000' };
  const prod = {
    NODE_ENV: 'production',
    APP_BASE_URL: 'https://spuntino.example',
    DATABASE_URL: 'postgres://x@localhost/y',
    APP_SECRET_KEY: Buffer.alloc(32, 1).toString('base64'),
  };

  it('is on in production by default, off in development, off with "off" or empty', () => {
    expect(loadConfig(prod).updateRepo).toBe(DEFAULT_UPDATE_REPO);
    expect(loadConfig(base).updateRepo).toBeNull();
    expect(loadConfig({ ...prod, UPDATE_CHECK_REPO: 'off' }).updateRepo).toBeNull();
    expect(loadConfig({ ...prod, UPDATE_CHECK_REPO: '' }).updateRepo).toBeNull();
    expect(loadConfig({ ...base, UPDATE_CHECK_REPO: 'me/fork' }).updateRepo).toBe('me/fork');
  });

  it('accepts only owner/repository', () => {
    for (const bad of ['https://github.example/a/b', 'a/b/c', '../a', 'a', 'a/b?x=1']) {
      expect(() => loadConfig({ ...base, UPDATE_CHECK_REPO: bad })).toThrow(/UPDATE_CHECK_REPO/);
    }
  });
});
