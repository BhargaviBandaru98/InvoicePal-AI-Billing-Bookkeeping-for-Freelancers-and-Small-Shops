import { pino, type Logger } from 'pino';

export type { Logger };

export function createLogger(level: string, service: 'api' | 'worker'): Logger {
  return pino({
    level,
    base: { service },
    // Never write credentials or tokens to logs.
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.token'],
      censor: '[redacted]',
    },
  });
}
