import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startBackupScheduler, type BackupService } from './service';

function fakeService(tick: () => Promise<string | null> = async () => null) {
  return { markInterrupted: vi.fn(async () => 0), resumeCopies: vi.fn(async () => {}), tick: vi.fn(tick) };
}

describe('backup scheduler', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('waits for the first delay, then checks every interval; stop() ends it', async () => {
    const svc = fakeService();
    const logger = { error: vi.fn() };
    const stop = startBackupScheduler(svc as unknown as BackupService, logger, { intervalMs: 1000, firstDelayMs: 500 });
    await vi.advanceTimersByTimeAsync(499);
    expect(svc.tick).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(svc.markInterrupted).toHaveBeenCalledTimes(1);
    expect(svc.tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(svc.tick).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(svc.tick).toHaveBeenCalledTimes(3);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('a problem with the copies left behind does not stop the backups', async () => {
    const svc = fakeService();
    svc.resumeCopies.mockRejectedValue(new Error('database'));
    const logger = { error: vi.fn() };
    const stop = startBackupScheduler(svc as unknown as BackupService, logger, { intervalMs: 1000, firstDelayMs: 0 });
    await vi.advanceTimersByTimeAsync(1);
    expect(svc.tick).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    stop();
  });

  it('stop() before the first check means no check at all', async () => {
    const svc = fakeService();
    const stop = startBackupScheduler(svc as unknown as BackupService, { error: vi.fn() }, { firstDelayMs: 100 });
    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(svc.tick).not.toHaveBeenCalled();
  });

  it('logs a failed check and keeps going', async () => {
    const svc = fakeService(async () => {
      throw new Error('db down');
    });
    const logger = { error: vi.fn() };
    const stop = startBackupScheduler(svc as unknown as BackupService, logger, { intervalMs: 1000, firstDelayMs: 0 });
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error.mock.calls[0]![1]).toBe('pianificazione dei backup non riuscita');
    stop();
  });

  it('never overlaps: a slow check makes the next ones skip', async () => {
    let release!: () => void;
    const svc = fakeService(
      () =>
        new Promise((resolve) => {
          release = () => resolve(null);
        }),
    );
    const stop = startBackupScheduler(
      svc as unknown as BackupService,
      { error: vi.fn() },
      { intervalMs: 1000, firstDelayMs: 0 },
    );
    await vi.advanceTimersByTimeAsync(3500);
    expect(svc.tick).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(1000);
    expect(svc.tick).toHaveBeenCalledTimes(2);
    stop();
  });
});
