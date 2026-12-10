import { Worker } from 'bullmq';
import { loadEnv } from '../config/env.js';
import { connectMongo, disconnectMongo } from '../data/mongo.js';
import { onShutdown } from '../lifecycle.js';
import { createLogger } from '../logger.js';
import { initSentry, Sentry } from '../observability/sentry.js';
import { QUEUE, redisConnection } from '../queue/queues.js';
import { processSystemJob } from './processors/system.js';

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL, 'worker');
initSentry(env, 'worker');

try {
  await connectMongo(env.MONGODB_URI);

  const worker = new Worker(QUEUE.system, processSystemJob, {
    connection: redisConnection(env.REDIS_URL),
    concurrency: 5,
  });

  worker.on('completed', (job) => logger.debug({ jobId: job.id, name: job.name }, 'job completed'));
  worker.on('failed', (job, err) => {
    logger.error({ err, jobId: job?.id, name: job?.name, attempts: job?.attemptsMade }, 'job failed');
    Sentry.captureException(err, { tags: { queue: QUEUE.system, job: job?.name } });
  });
  worker.on('error', (err) => logger.error({ err }, 'worker error'));

  await worker.waitUntilReady();
  logger.info({ queues: [QUEUE.system], version: env.APP_VERSION }, 'worker ready');

  onShutdown(logger, async () => {
    // Lets the jobs in progress finish before the process exits.
    await worker.close();
    await disconnectMongo();
    await Sentry.flush(2_000);
  });
} catch (err) {
  logger.fatal({ err }, 'worker failed to start');
  await Sentry.flush(2_000);
  process.exit(1);
}
