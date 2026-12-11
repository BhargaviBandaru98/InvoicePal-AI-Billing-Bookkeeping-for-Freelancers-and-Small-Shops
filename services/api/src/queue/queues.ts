import { Queue, type ConnectionOptions } from 'bullmq';

import type { Language } from '../data/accounts.js';

/** Every queue the worker listens on. */
export const QUEUE = {
  system: 'system',
  /** Invoice PDFs (D14). */
  pdf: 'pdf',
} as const;

export type SystemJob = { name: 'ping'; data: { sentAt: string } };

export type PdfJobData = { businessId: string; invoiceId: string; language: Language };

/** What the API needs from the PDF queue; tests pass a fake. */
export interface PdfQueue {
  /**
   * Asks the worker for the PDF; a request for the same bill, state (status and amount paid, see
   * pdfStateName) and language already waiting is dropped.
   */
  request(job: PdfJobData & { state: string }): Promise<void>;
}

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

export function createPdfQueue(redisUrl: string): PdfQueue & { close(): Promise<void> } {
  const queue = new Queue<PdfJobData, unknown, 'invoice'>(QUEUE.pdf, {
    connection: redisConnection(redisUrl),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2_000 },
      // Finished jobs are removed so the same bill can be asked for again later (for example after a cancel).
      removeOnComplete: true,
      removeOnFail: { count: 1_000 },
    },
  });
  return {
    async request({ businessId, invoiceId, language, state }) {
      // A fixed ID per bill, state and language: BullMQ ignores a second add while the first is still there.
      const jobId = `${invoiceId}-${state}-${language}`;
      // A job that used up its retries keeps the ID; clear it so asking again starts a fresh try.
      const previous = await queue.getJob(jobId);
      if (previous && (await previous.isFailed())) await previous.remove();
      await queue.add('invoice', { businessId, invoiceId, language }, { jobId });
    },
    close: () => queue.close(),
  };
}
