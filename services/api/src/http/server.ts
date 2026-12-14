import { providersFromEnv } from '../ai/providers.js';
import { createRedisAiUsage } from '../ai/quota.js';
import { createFirebaseVerifier } from '../auth/verifier.js';
import { loadEnv, publicBaseUrl, s3Config } from '../config/env.js';
import { createMongoAccountStore } from '../data/accounts.js';
import { createMongoCaptureStore } from '../data/captures.js';
import { createMongoDeviceStore } from '../data/devices.js';
import { createMongoExpenseStore } from '../data/expenses.js';
import { createMongoInvoiceStore } from '../data/invoices.js';
import { createMongoLedgerStore } from '../data/ledger.js';
import { createMongoMasterStore } from '../data/masters.js';
import { createMongoReminderStore } from '../data/reminders.js';
import { createMongoReportStore } from '../data/reports.js';
import { createMongoStaffStore } from '../data/staff.js';
import { connectMongo, disconnectMongo, pingMongo } from '../data/mongo.js';
import { createFileStore } from '../files/store.js';
import { onShutdown } from '../lifecycle.js';
import { createLogger } from '../logger.js';
import { initSentry, Sentry } from '../observability/sentry.js';
import { createCaptureQueue, createInsightsQueue, createPdfQueue, createSystemQueue, queueBase } from '../queue/queues.js';
import { createRedis } from '../queue/redis.js';
import { createApp } from './app.js';
import { createRedisRateLimiter } from './rate-limit.js';

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL, 'api');
const sentryOn = initSentry(env, 'api');

try {
  await connectMongo(env.MONGODB_URI);
  const redis = createRedis(env.REDIS_URL);
  await redis.connect();
  const base = queueBase(env.REDIS_URL, env.QUEUE_PREFIX);
  const pdfQueue = createPdfQueue(base);
  const captureQueue = createCaptureQueue(base);
  const systemQueue = createSystemQueue(base);

  const app = createApp({
    logger,
    version: env.APP_VERSION,
    checks: [
      { name: 'mongo', check: pingMongo },
      { name: 'redis', check: async () => void (await redis.ping()) },
    ],
    accounts: {
      verifier: createFirebaseVerifier(env.FIREBASE_PROJECT_ID),
      store: createMongoAccountStore(),
      rateLimit: createRedisRateLimiter(redis, (err) => logger.warn({ err }, 'rate limit not checked')),
      staffEmails: new Set(env.STAFF_EMAILS),
    },
    masters: createMongoMasterStore(),
    invoices: createMongoInvoiceStore(),
    ledger: createMongoLedgerStore(),
    reminders: createMongoReminderStore(),
    devices: createMongoDeviceStore(),
    expenses: createMongoExpenseStore(),
    reports: createMongoReportStore(),
    insightsQueue: createInsightsQueue(systemQueue),
    pdfQueue,
    // Without S3 (development), upload links point at the API's own /dev-uploads route.
    files: createFileStore(s3Config(env), env.FILES_DIR, { baseUrl: publicBaseUrl(env) }),
    captures: createMongoCaptureStore(),
    captureQueue,
    ai: {
      enabled: env.AI_CAPTURE_ENABLED && providersFromEnv(env).length > 0,
      dailyLimit: env.AI_DAILY_CAPTURE_LIMIT,
      usage: createRedisAiUsage(redis),
    },
    staff: createMongoStaffStore(),
    publicBaseUrl: publicBaseUrl(env),
    corsOrigins: env.CORS_ORIGINS,
    ...(sentryOn ? { onError: (err: unknown) => void Sentry.captureException(err) } : {}),
  });

  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, version: env.APP_VERSION }, 'API listening');
  });

  onShutdown(logger, async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await pdfQueue.close();
    await captureQueue.close();
    await systemQueue.close();
    await redis.quit();
    await disconnectMongo();
    await Sentry.flush(2_000);
  });
} catch (err) {
  logger.fatal({ err }, 'API failed to start');
  await Sentry.flush(2_000);
  process.exit(1);
}
