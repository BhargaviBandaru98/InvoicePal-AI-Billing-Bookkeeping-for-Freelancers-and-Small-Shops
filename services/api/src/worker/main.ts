import { Worker } from 'bullmq';
import { loadEnv, r2Config } from '../config/env.js';
import { createMongoInvoiceStore } from '../data/invoices.js';
import { connectMongo, disconnectMongo } from '../data/mongo.js';
import { createFileStore } from '../files/store.js';
import { onShutdown } from '../lifecycle.js';
import { createLogger } from '../logger.js';
import { initSentry, Sentry } from '../observability/sentry.js';
import { QUEUE, redisConnection, type PdfJobData } from '../queue/queues.js';
import { createPdfMaker } from './pdf.js';
import { pdfProcessor } from './processors/pdf.js';
import { processSystemJob } from './processors/system.js';

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL, 'worker');
initSentry(env, 'worker');

try {
  await connectMongo(env.MONGODB_URI);
  if (!env.CHROME_PATH) throw new Error('CHROME_PATH is not set: the worker needs Chrome or Chromium for PDFs');
  const maker = createPdfMaker(env.CHROME_PATH, { noSandbox: env.CHROME_NO_SANDBOX });

  const workers = [
    new Worker(QUEUE.system, processSystemJob, { connection: redisConnection(env.REDIS_URL), concurrency: 5 }),
    new Worker<PdfJobData>(
      QUEUE.pdf,
      pdfProcessor({
        invoices: createMongoInvoiceStore(),
        files: createFileStore(r2Config(env), env.FILES_DIR),
        maker,
      }),
      // One browser; a few pages at a time is enough for a small shop's bills.
      { connection: redisConnection(env.REDIS_URL), concurrency: 2 },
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
  logger.info({ queues: workers.map((w) => w.name), version: env.APP_VERSION }, 'worker ready');

  onShutdown(logger, async () => {
    // Lets the jobs in progress finish before the process exits.
    await Promise.all(workers.map((w) => w.close()));
    await maker.close();
    await disconnectMongo();
    await Sentry.flush(2_000);
  });
} catch (err) {
  logger.fatal({ err }, 'worker failed to start');
  await Sentry.flush(2_000);
  process.exit(1);
}
