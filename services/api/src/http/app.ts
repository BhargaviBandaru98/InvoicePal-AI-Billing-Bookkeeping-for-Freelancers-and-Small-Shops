import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { pinoHttp } from 'pino-http';
import type { Logger } from '../logger.js';
import { sendError } from './errors.js';

export type ReadinessCheck = { name: string; check: () => Promise<void> };

export type AppDeps = {
  logger: Logger;
  version: string;
  checks: ReadinessCheck[];
  /** Called for unexpected errors, e.g. to report them to Sentry. */
  onError?: (err: unknown) => void;
};

const REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;
const CHECK_TIMEOUT_MS = 2_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  // One proxy hop in front of the API (Cloudflare Tunnel), so req.ip is the client's address.
  app.set('trust proxy', 1);

  app.use(
    pinoHttp({
      logger: deps.logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id = typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === '/v1/health' },
    }),
  );
  app.use(express.json({ limit: '100kb' }));

  const v1 = express.Router();

  v1.get('/health', (_req, res) => {
    res.json({ status: 'ok', version: deps.version });
  });

  v1.get('/ready', async (req, res) => {
    const results = await Promise.all(
      deps.checks.map(async ({ name, check }) => {
        try {
          await withTimeout(check(), CHECK_TIMEOUT_MS);
          return [name, 'up'] as const;
        } catch (err) {
          req.log.warn({ err, check: name }, 'readiness check failed');
          return [name, 'down'] as const;
        }
      }),
    );
    const ready = results.every(([, state]) => state === 'up');
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', checks: Object.fromEntries(results) });
  });

  app.use('/v1', v1);

  app.use((req, res) => {
    sendError(res, 404, 'not_found', `No route for ${req.method} ${req.path}`, req.id);
  });

  const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
    const type = typeof err === 'object' && err !== null && 'type' in err ? err.type : undefined;
    if (type === 'entity.parse.failed') {
      sendError(res, 400, 'invalid_json', 'Request body is not valid JSON', req.id);
      return;
    }
    if (type === 'entity.too.large') {
      sendError(res, 413, 'payload_too_large', 'Request body is too large', req.id);
      return;
    }
    req.log.error({ err }, 'unhandled error');
    deps.onError?.(err);
    sendError(res, 500, 'internal', 'Something went wrong', req.id);
  };
  app.use(errorHandler);

  return app;
}
