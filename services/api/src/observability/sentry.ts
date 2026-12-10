import * as Sentry from '@sentry/node';
import type { Env } from '../config/env.js';

/** Error reporting is on only when SENTRY_DSN is set (staging and production). */
export function initSentry(env: Env, service: 'api' | 'worker'): boolean {
  if (!env.SENTRY_DSN) return false;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    release: env.APP_VERSION,
    serverName: service,
    // Customer data (bodies, cookies, query strings) never leaves our server in error reports.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: ['user-agent', 'x-request-id'] }, response: false },
      httpBodies: [],
      urlQueryParams: false,
    },
    tracesSampleRate: 0,
  });
  return true;
}

export { Sentry };
