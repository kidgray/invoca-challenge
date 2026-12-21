import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShutdown } from './lifecycle.js';

function setup(close: () => Promise<void>) {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const exit = vi.fn();
  const shutdown = createShutdown({ logger, close, exit });
  return { logger, exit, shutdown };
}

describe('shutdown', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('logs the signal, closes, and exits 0 without waiting for the watchdog', async () => {
    const close = vi.fn(() => Promise.resolve());
    const { logger, exit, shutdown } = setup(close);
    shutdown('SIGTERM');
    expect(logger.info).toHaveBeenCalledWith({ signal: 'SIGTERM' }, 'shutting down');
    await vi.advanceTimersByTimeAsync(0);
    expect(close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('exits 1 with a log line when closing has not finished after 5 s', async () => {
    const { logger, exit, shutdown } = setup(() => new Promise<void>(() => undefined));
    shutdown('SIGINT');
    await vi.advanceTimersByTimeAsync(4_999);
    expect(exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(logger.error).toHaveBeenCalledWith('graceful shutdown did not finish within 5 s, exiting');
  });

  it('exits 1 immediately on a second signal, without closing twice', async () => {
    const close = vi.fn(() => new Promise<void>(() => undefined));
    const { logger, exit, shutdown } = setup(close);
    shutdown('SIGTERM');
    shutdown('SIGINT');
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(logger.warn).toHaveBeenCalledWith({ signal: 'SIGINT' }, 'second signal received, forcing exit');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('exits 1 and logs the error when close fails', async () => {
    const failure = new Error('boom');
    const { logger, exit, shutdown } = setup(() => Promise.reject(failure));
    shutdown('SIGTERM');
    await vi.advanceTimersByTimeAsync(0);
    expect(logger.error).toHaveBeenCalledWith({ err: failure }, 'shutdown failed');
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });
});
