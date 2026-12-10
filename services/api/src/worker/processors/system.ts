import { UnrecoverableError, type Job } from 'bullmq';
import type { SystemJob } from '../../queue/queues.js';

export type PingResult = { pong: true; sentAt: string; handledAt: string };

/** Phase 0 test job: proves the API -> Redis -> worker path works end to end. */
export async function processSystemJob(job: Job<SystemJob['data'], unknown, string>): Promise<PingResult> {
  switch (job.name) {
    case 'ping':
      return { pong: true, sentAt: job.data.sentAt, handledAt: new Date().toISOString() };
    default:
      // A job we don't know is a bug, not a temporary failure: don't retry it.
      throw new UnrecoverableError(`Unknown system job: ${job.name}`);
  }
}
