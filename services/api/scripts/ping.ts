// Sends one test job through Redis to a running worker and prints the reply.
// Usage: npm run worker:ping   (needs the worker running: npm run dev:worker)
import { QueueEvents } from 'bullmq';
import { loadEnv } from '../src/config/env.js';
import { createLogger } from '../src/logger.js';
import { createSystemQueue, QUEUE, redisConnection } from '../src/queue/queues.js';

const env = loadEnv();
const logger = createLogger('info', 'api');
const queue = createSystemQueue(env.REDIS_URL);
const events = new QueueEvents(QUEUE.system, { connection: redisConnection(env.REDIS_URL) });

try {
  await events.waitUntilReady();
  const job = await queue.add('ping', { sentAt: new Date().toISOString() });
  const result = await job.waitUntilFinished(events, 15_000);
  logger.info({ jobId: job.id, result }, 'worker answered');
} catch (err) {
  logger.error({ err }, 'ping failed: is the worker running?');
  process.exitCode = 1;
} finally {
  await events.close();
  await queue.close();
}
