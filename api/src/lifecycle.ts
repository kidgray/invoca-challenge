export interface LifecycleLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object | string, msg?: string): void;
}

/**
 * Builds the signal handler for graceful shutdown. `close` stops the replay loop and the servers; if it
 * has not finished after `watchdogMs` (open sockets or keep-alive connections can stall it) the process
 * exits 1 rather than hanging the container. A second signal means the operator is done waiting.
 */
export function createShutdown(opts: {
  logger: LifecycleLogger; close: () => Promise<void>; exit: (code: number) => void; watchdogMs?: number;
}): (signal: string) => void {
  const { logger, close, exit } = opts;
  let shuttingDown = false;
  return (signal) => {
    if (shuttingDown) {
      logger.warn({ signal }, 'second signal received, forcing exit');
      exit(1);
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    const watchdog = setTimeout(() => {
      logger.error('graceful shutdown did not finish within 5 s, exiting');
      exit(1);
    }, opts.watchdogMs ?? 5000);
    watchdog.unref();
    close().then(
      () => { clearTimeout(watchdog); exit(0); },
      (err: unknown) => { clearTimeout(watchdog); logger.error({ err }, 'shutdown failed'); exit(1); },
    );
  };
}
