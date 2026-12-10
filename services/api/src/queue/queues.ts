import { Queue, type ConnectionOptions } from 'bullmq';

/** Every queue the worker listens on. Phase 0 has only the system queue. */
export const QUEUE = {
  system: 'system',
} as const;

export type SystemJob = { name: 'ping'; data: { sentAt: string } };

/** BullMQ needs maxRetriesPerRequest: null so blocking commands are never cut short. */
export function redisConnection(url: string): ConnectionOptions {
  return { url, maxRetriesPerRequest: null };
}

export function createSystemQueue(redisUrl: string): Queue<SystemJob['data'], unknown, SystemJob['name']> {
  return new Queue(QUEUE.system, {
    connection: redisConnection(redisUrl),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1_000 },
      removeOnComplete: { count: 1_000 },
      // Failed jobs are kept for inspection.
      removeOnFail: false,
    },
  });
}
