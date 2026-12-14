import { Worker } from 'bullmq';
import { providersFromEnv, speechProvidersFromEnv } from '../ai/providers.js';
import { createRedisAiUsage, createRedisProviderQuota } from '../ai/quota.js';
import { createAiRouter } from '../ai/router.js';
import { createSpeechRouter } from '../ai/speech.js';
import { createSignInRemover } from '../auth/sign-ins.js';
import { loadEnv, s3Config } from '../config/env.js';
import { createMongoAccountStore } from '../data/accounts.js';
import { createMongoAgentRunStore } from '../data/agent-runs.js';
import { createMongoCaptureStore } from '../data/captures.js';
import { createMongoDeviceStore } from '../data/devices.js';
import { createMongoErasureStore } from '../data/erasure.js';
import { createMongoExpenseStore } from '../data/expenses.js';
import { createMongoInvoiceStore } from '../data/invoices.js';
import { createMongoMasterStore } from '../data/masters.js';
import { createMongoReminderStore } from '../data/reminders.js';
import { createMongoReportStore } from '../data/reports.js';
import { connectMongo, disconnectMongo } from '../data/mongo.js';
import { createFileStore } from '../files/store.js';
import { onShutdown } from '../lifecycle.js';
import { createLogger } from '../logger.js';
import { initSentry, Sentry } from '../observability/sentry.js';
import {
  createReminderQueue,
  createSystemQueue,
  QUEUE,
  queueBase,
  scheduleErasure,
  type CaptureJobData,
  type PdfJobData,
  type ReportJobData,
} from '../queue/queues.js';
import { createRedis } from '../queue/redis.js';
import { createPdfMaker } from './pdf.js';
import { captureProcessor } from './processors/capture.js';
import { pdfProcessor } from './processors/pdf.js';
import { reminderJobs } from './processors/reminders.js';
import { makeReportPdf } from './processors/reports.js';
import { systemProcessor } from './processors/system.js';
import { createFirebasePushSender } from './push.js';

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL, 'worker');
initSentry(env, 'worker');

try {
  await connectMongo(env.MONGODB_URI);
  if (!env.CHROME_PATH) throw new Error('CHROME_PATH is not set: the worker needs Chrome or Chromium for PDFs');
  const maker = createPdfMaker(env.CHROME_PATH, { noSandbox: env.CHROME_NO_SANDBOX });

  const base = queueBase(env.REDIS_URL, env.QUEUE_PREFIX);
  // AI quotas are counted in Redis so every worker shares them (D19).
  const redis = createRedis(env.REDIS_URL);
  await redis.connect();
  const providers = providersFromEnv(env);
  const speechProviders = speechProvidersFromEnv(env);
  const quota = createRedisProviderQuota(redis);
  const files = createFileStore(s3Config(env), env.FILES_DIR);
  const invoices = createMongoInvoiceStore();
  const ai = {
    router: createAiRouter({ providers, quota }),
    speech: createSpeechRouter({ providers: speechProviders, quota }),
    usage: createRedisAiUsage(redis),
    enabled: env.AI_CAPTURE_ENABLED,
    dailyLimit: env.AI_DAILY_CAPTURE_LIMIT,
  };
  const accounts = createMongoAccountStore();
  // Notifications to the owner (D26): only with the project's service account key.
  const systemQueue = createSystemQueue(base);
  const reminderQueue = createReminderQueue(systemQueue);
  const push = env.FIREBASE_SERVICE_ACCOUNT_FILE
    ? createFirebasePushSender(env.FIREBASE_PROJECT_ID, env.FIREBASE_SERVICE_ACCOUNT_FILE, (code) =>
        logger.warn({ code }, 'a device could not be notified'),
      )
    : null;
  const reminders = push
    ? reminderJobs({
        accounts,
        devices: createMongoDeviceStore(),
        reminders: createMongoReminderStore(),
        queue: reminderQueue,
        push,
      })
    : null;
  const expenses = createMongoExpenseStore();
  const runs = createMongoAgentRunStore();
  const reports = { reports: createMongoReportStore(), expenses, accounts };
  // Deleting accounts and old bills (D36). The sign-in at Firebase needs the service account key too.
  const canRemoveSignIns = Boolean(env.FIREBASE_SERVICE_ACCOUNT_FILE ?? env.FIREBASE_AUTH_EMULATOR_HOST);
  if (!canRemoveSignIns) logger.warn('FIREBASE_SERVICE_ACCOUNT_FILE is not set: a deleted account keeps its sign-in at Firebase');
  const erasure = {
    store: createMongoErasureStore(),
    files,
    removeSignIn: canRemoveSignIns ? createSignInRemover(env.FIREBASE_PROJECT_ID, env.FIREBASE_SERVICE_ACCOUNT_FILE) : null,
    onFailed: (err: unknown, what: object) => logger.error({ err, ...what }, 'could not be deleted'),
  };
  const makeBillPdf = pdfProcessor({ invoices, files, maker });
  const workers = [
    new Worker(QUEUE.system, systemProcessor(reminders, { ...reports, runs, router: ai.router }, erasure), { ...base, concurrency: 5 }),
    new Worker<PdfJobData | ReportJobData>(
      QUEUE.pdf,
      (job) => ('invoiceId' in job.data ? makeBillPdf({ data: job.data }) : makeReportPdf({ ...reports, files, maker }, job.data)),
      // One browser; a few pages at a time is enough for a small shop's bills.
      { ...base, concurrency: 2 },
    ),
    new Worker<CaptureJobData>(
      QUEUE.capture,
      captureProcessor({
        captures: createMongoCaptureStore(),
        masters: createMongoMasterStore(),
        expenses,
        runs,
        files,
        accounts,
        invoices,
        ai,
      }),
      { ...base, concurrency: 5 },
    ),
  ];

  for (const worker of workers) {
    const queue = worker.name;
    worker.on('completed', (job) => logger.debug({ queue, jobId: job.id, name: job.name }, 'job completed'));
    worker.on('failed', (job, err) => {
      logger.error({ err, queue, jobId: job?.id, name: job?.name, attempts: job?.attemptsMade }, 'job failed');
      Sentry.captureException(err, { tags: { queue, job: job?.name } });
    });
    worker.on('error', (err) => logger.error({ err, queue }, 'worker error'));
  }

  await Promise.all(workers.map((w) => w.waitUntilReady()));
  if (reminders) await reminderQueue.scheduleSweep();
  await scheduleErasure(systemQueue);
  logger.info(
    {
      queues: workers.map((w) => w.name),
      version: env.APP_VERSION,
      aiProviders: providers.map((p) => `${p.name}:${p.model}${p.visionModel ? ` (photos: ${p.visionModel})` : ''}`),
      speechProviders: speechProviders.map((p) => `${p.name}:${p.model}`),
      aiCapture: env.AI_CAPTURE_ENABLED,
      notifications: reminders !== null,
    },
    'worker ready',
  );

  onShutdown(logger, async () => {
    // Lets the jobs in progress finish before the process exits.
    await Promise.all(workers.map((w) => w.close()));
    await systemQueue.close();
    await maker.close();
    await redis.quit();
    await disconnectMongo();
    await Sentry.flush(2_000);
  });
} catch (err) {
  logger.fatal({ err }, 'worker failed to start');
  await Sentry.flush(2_000);
  process.exit(1);
}
