import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from './db/client';
import { startMaintenance } from './maintenance';

const db = {} as Database;
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('startMaintenance', () => {
  it('runs after the first delay, then at every interval, until stopped', async () => {
    const run = vi.fn(async () => ({
      sessions: 2,
      throttle: 0,
      audit: 1,
      places: 0,
      users: 0,
      emailTokens: 0,
      lists: 0,
      orphans: 0,
    }));
    const stop = startMaintenance(db, logger, { firstDelayMs: 1000, intervalMs: 5000, run });
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      { removed: { sessions: 2, throttle: 0, audit: 1, places: 0, users: 0, emailTokens: 0, lists: 0, orphans: 0 } },
      expect.any(String),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(run).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('logs a failure and keeps going', async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValue({
      sessions: 0,
      throttle: 0,
      audit: 0,
      places: 0,
      users: 0,
      emailTokens: 0,
      lists: 0,
      orphans: 0,
    });
    const stop = startMaintenance(db, logger, { firstDelayMs: 10, intervalMs: 100, run });
    await vi.advanceTimersByTimeAsync(10);
    expect(logger.error).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(run).toHaveBeenCalledTimes(2);
    expect(logger.info).toHaveBeenCalledTimes(1);
    stop();
  });

  it('stopping before the first run cancels it', async () => {
    const run = vi.fn();
    startMaintenance(db, logger, { firstDelayMs: 1000, run })();
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).not.toHaveBeenCalled();
  });
});
