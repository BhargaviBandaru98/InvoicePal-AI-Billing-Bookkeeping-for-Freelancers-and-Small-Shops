import { UnrecoverableError, type Job } from 'bullmq';
import { z } from 'zod';
import type { SystemJob } from '../../queue/queues.js';
import { erase, type ErasureDeps } from './erasure.js';
import type { reminderJobs } from './reminders.js';
import { writeExplanation } from './reports.js';

export type PingResult = { pong: true; sentAt: string; handledAt: string };

const pingDataSchema = z.object({ sentAt: z.string() });

/** Small jobs that need no queue of their own. `reminders` is null while notifications are not set up (D26). */
export function systemProcessor(
  reminders: ReturnType<typeof reminderJobs> | null,
  insights: Parameters<typeof writeExplanation>[0] | null = null,
  erasure: ErasureDeps | null = null,
) {
  return async (job: Job<SystemJob['data'], unknown, string>) => {
    switch (job.name) {
      case 'ping': {
        // Phase 0 test job: proves the API -> Redis -> worker path works end to end.
        const { sentAt } = pingDataSchema.parse(job.data);
        return { pong: true, sentAt, handledAt: new Date().toISOString() } satisfies PingResult;
      }
      case 'reminders.sweep':
        return reminders ? reminders.sweep() : { skipped: 'not_set_up' };
      case 'reminders.notify':
        return reminders ? reminders.notify(job.data) : { skipped: 'not_set_up' };
      case 'insights.explain':
        return insights ? writeExplanation(insights, job.data, job.id ?? null) : { skipped: 'not_set_up' };
      case 'data.erase':
        return erasure ? erase(erasure) : { skipped: 'not_set_up' };
      default:
        // A job we don't know is a bug, not a temporary failure: don't retry it.
        throw new UnrecoverableError(`Unknown system job: ${job.name}`);
    }
  };
}
