import type { Logger } from './logger.js';

const cleanups: (() => Promise<void>)[] = [];

/**
 * Runs cleanup once on SIGTERM or SIGINT, and exits even if cleanup hangs. When the API and the worker share a process
 * (all.ts), the one started last stops first, so the worker's jobs end while the database is still connected.
 */
export function onShutdown(logger: Logger, cleanup: () => Promise<void>, timeoutMs = 10_000): void {
  if (cleanups.push(cleanup) > 1) return;
  let stopping = false;
  const stop = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    const force = setTimeout(() => {
      logger.error('shutdown timed out, exiting');
      process.exit(1);
    }, timeoutMs);
    force.unref();
    void (async () => {
      for (const run of cleanups.toReversed()) await run();
    })()
      .then(() => process.exit(0))
      .catch((err: unknown) => {
        logger.error({ err }, 'shutdown failed');
        process.exit(1);
      });
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
