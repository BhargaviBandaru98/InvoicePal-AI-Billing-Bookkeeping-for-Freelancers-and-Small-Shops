import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { pinoHttp } from 'pino-http';
import type { Logger } from '../logger.js';
import type { CaptureStore } from '../data/captures.js';
import type { DeviceStore } from '../data/devices.js';
import type { ExpenseStore } from '../data/expenses.js';
import type { InvoiceStore } from '../data/invoices.js';
import type { LedgerStore } from '../data/ledger.js';
import { MAX_CAPTURE_FILE_BYTES } from '../files/capture-files.js';
import type { FileStore } from '../files/store.js';
import type { CaptureQueue, InsightsQueue, PdfQueue } from '../queue/queues.js';
import type { MasterStore } from '../data/masters.js';
import type { ReminderStore } from '../data/reminders.js';
import type { ReportStore } from '../data/reports.js';
import type { StaffStore } from '../data/staff.js';
import { accountRoutes, type AccountDeps } from './accounts.js';
import { captureRoutes, type AiUsageDeps } from './captures.js';
import { sendError } from './errors.js';
import { expenseRoutes } from './expenses.js';
import { invoiceRoutes } from './invoices.js';
import { masterRoutes } from './masters.js';
import { paymentRoutes } from './payments.js';
import { hideLinkToken, publicRoutes } from './public.js';
import { reminderRoutes } from './reminders.js';
import { reportRoutes } from './reports.js';
import { shopExportRoutes } from './shop-export.js';
import { staffRoutes } from './staff.js';

export type ReadinessCheck = { name: string; check: () => Promise<void> };

export type AppDeps = {
  logger: Logger;
  version: string;
  checks: ReadinessCheck[];
  /** Sign-in and business setup. */
  accounts: AccountDeps;
  /** Customers and items (F3). */
  masters: MasterStore;
  /** Invoices (F2). */
  invoices: InvoiceStore;
  /** Payments and the udhaar ledger (F5). */
  ledger: LedgerStore;
  /** Payment reminders (F4, D25). */
  reminders: ReminderStore;
  /** The owner's devices to notify (D26). */
  devices: DeviceStore;
  /** The expense log (F6, D27). */
  expenses: ExpenseStore;
  /** The monthly summary and the top sellers (F7, FR-9.3, D33), and the queue that has a month explained. */
  reports: ReportStore;
  insightsQueue: InsightsQueue;
  /** Invoice PDFs: the queue that makes them and where they are kept (D14). */
  pdfQueue: PdfQueue;
  files: FileStore;
  /** Captures and the queue the agents read them from (F1, D18). */
  captures: CaptureStore;
  captureQueue: CaptureQueue;
  ai: AiUsageDeps;
  /** Agent runs of every business, for InvoicePal's staff (D10, D23). */
  staff: StaffStore;
  /** Address customer links start with, without a trailing slash. */
  publicBaseUrl: string;
  /** The clock; tests pin it to a date. */
  now?: () => Date;
  /** Browser origins allowed to call the API (the Flutter web app). */
  corsOrigins?: string[];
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
      // A customer link's token opens the bill, so it never reaches the logs: not in the address, and not in
      // the Referer a browser sends when the bill page loads its fonts.
      serializers: {
        req: (req: { url: string; query?: unknown; headers?: Record<string, unknown> }) => {
          const referer = req.headers?.referer;
          const { query: _query, ...rest } = req;
          return {
            ...rest,
            // Without what is asked after the "?": a search can be a customer's name or phone number.
            url: hideLinkToken(req.url.split('?', 1)[0] ?? ''),
            ...(typeof referer === 'string' ? { headers: { ...req.headers, referer: hideLinkToken(referer) } } : {}),
          };
        },
      },
    }),
  );
  // For every answer (D35). The customer's bill pages set their own, wider content policy.
  app.use((_req, res, next) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('strict-transport-security', 'max-age=31536000');
    res.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    next();
  });

  // CORS for the Flutter web app: only listed origins, and only what the app needs.
  const allowed = new Set(deps.corsOrigins ?? []);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowed.has(origin)) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('vary', 'Origin');
      res.setHeader('access-control-expose-headers', 'x-request-id, retry-after');
      if (req.method === 'OPTIONS') {
        res.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE');
        res.setHeader('access-control-allow-headers', 'authorization, content-type, x-request-id, idempotency-key');
        res.setHeader('access-control-max-age', '600');
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.use(express.json({ limit: '100kb' }));

  const v1 = express.Router();
  v1.use((_req, res, next) => {
    res.setHeader('cache-control', 'private, no-store');
    next();
  });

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

  v1.use(accountRoutes({ ...deps.accounts, ...(deps.now ? { now: deps.now } : {}) }));
  v1.use(
    shopExportRoutes({
      ...deps.accounts,
      masters: deps.masters,
      invoices: deps.invoices,
      ledger: deps.ledger,
      expenses: deps.expenses,
      captures: deps.captures,
      files: deps.files,
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  // Before masters and invoices: it serves paths under /customers and /invoices with its own guards.
  v1.use(
    paymentRoutes({
      ...deps.accounts,
      masters: deps.masters,
      invoices: deps.invoices,
      ledger: deps.ledger,
      publicBaseUrl: deps.publicBaseUrl,
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  // Before invoices: it serves /invoices/{id}/reminders with its own guards.
  v1.use(
    reminderRoutes({
      ...deps.accounts,
      invoices: deps.invoices,
      reminders: deps.reminders,
      devices: deps.devices,
      publicBaseUrl: deps.publicBaseUrl,
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  v1.use(masterRoutes({ ...deps.accounts, masters: deps.masters }));
  v1.use(
    invoiceRoutes({
      ...deps.accounts,
      masters: deps.masters,
      invoices: deps.invoices,
      pdfQueue: deps.pdfQueue,
      ledger: deps.ledger,
      publicBaseUrl: deps.publicBaseUrl,
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );

  v1.use(
    captureRoutes({
      ...deps.accounts,
      captures: deps.captures,
      captureQueue: deps.captureQueue,
      ai: deps.ai,
      files: deps.files,
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );

  v1.use(expenseRoutes({ ...deps.accounts, expenses: deps.expenses, captures: deps.captures, items: deps.masters, ...(deps.now ? { now: deps.now } : {}) }));

  v1.use(
    reportRoutes({
      ...deps.accounts,
      reports: deps.reports,
      expenses: deps.expenses,
      files: deps.files,
      pdfQueue: deps.pdfQueue,
      insightsQueue: deps.insightsQueue,
      ai: deps.ai,
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );

  v1.use(staffRoutes({ ...deps.accounts, staff: deps.staff }));

  app.use('/v1', v1);

  // Development only, while files are in a local folder: the target of its signed upload links (D20). S3 storage
  // takes the PUT itself, so this route does not exist there.
  const acceptUpload = deps.files.acceptUpload;
  if (acceptUpload) {
    app.put('/dev-uploads', express.raw({ type: () => true, limit: MAX_CAPTURE_FILE_BYTES }), async (req, res) => {
      const body = Buffer.isBuffer(req.body) ? new Uint8Array(req.body) : new Uint8Array();
      const ok = await acceptUpload(req.query, req.get('content-type'), body);
      if (!ok) return sendError(res, 401, 'unauthorized', 'The upload link is not valid or has expired', req.id);
      res.status(200).end();
    });
  }
  app.use(
    publicRoutes({
      invoices: deps.invoices,
      files: deps.files,
      pdfQueue: deps.pdfQueue,
      rateLimit: deps.accounts.rateLimit,
    }),
  );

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
    // A request Express itself could not read: a broken %-code in the address, an unknown charset or encoding.
    const status = typeof err === 'object' && err !== null && 'status' in err ? Number(err.status) : 500;
    if (status >= 400 && status < 500) {
      sendError(res, status, 'validation_failed', 'The request could not be read', req.id);
      return;
    }
    req.log.error({ err }, 'unhandled error');
    deps.onError?.(err);
    sendError(res, 500, 'internal', 'Something went wrong', req.id);
  };
  app.use(errorHandler);

  return app;
}
