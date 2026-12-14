import { Queue, type ConnectionOptions } from 'bullmq';

import type { Language } from '../data/accounts.js';

/** Every queue the worker listens on. */
export const QUEUE = {
  system: 'system',
  /** Invoice PDFs (D14). */
  pdf: 'pdf',
  /** Reading captures with the agents (D18). */
  capture: 'capture',
} as const;

export type SystemJob =
  | { name: 'ping'; data: { sentAt: string } }
  /** Every morning; it adds a notify job for each business with a device (D26). */
  | { name: 'reminders.sweep'; data: Record<string, never> }
  | { name: 'reminders.notify'; data: { businessId: string } }
  /** Every night: deletes accounts whose day has come and bills past their years (D36). */
  | { name: 'data.erase'; data: Record<string, never> }
  /** The owner asked for the short text about a month (D33). */
  | { name: 'insights.explain'; data: ReportJobData };

export type PdfJobData = { businessId: string; invoiceId: string; language: Language };
/** A month's summary (F7, D33); month is YYYY-MM. */
export type ReportJobData = { businessId: string; month: string; language: Language };

/** What the API needs from the PDF queue; tests pass a fake. */
export interface PdfQueue {
  /**
   * Asks the worker for the PDF; a request for the same bill, state (status and amount paid, see
   * pdfStateName) and language already waiting is dropped.
   */
  request(job: PdfJobData & { state: string }): Promise<void>;
  /** Asks for the PDF of a month's summary; a request already waiting is dropped. */
  requestReport(job: ReportJobData): Promise<void>;
}

/** Where the queues live, for every Queue, Worker and QueueEvents. */
export type QueueBase = { connection: ConnectionOptions; prefix: string };

/**
 * BullMQ needs maxRetriesPerRequest: null so blocking commands are never cut short. The key prefix (QUEUE_PREFIX,
 * default "bull") keeps another set of processes on the same Redis, such as the end-to-end tests, on its own queues.
 */
export function queueBase(redisUrl: string, prefix: string): QueueBase {
  return { connection: { url: redisUrl, maxRetriesPerRequest: null }, prefix };
}

export function createSystemQueue(base: QueueBase): Queue<SystemJob['data'], unknown, SystemJob['name']> {
  return new Queue(QUEUE.system, {
    ...base,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1_000 },
      removeOnComplete: { count: 1_000 },
      // Failed jobs are kept for inspection.
      removeOnFail: false,
    },
  });
}

/** Runs the nightly deletion (D36) at 3 am in India, when nobody is billing. */
export async function scheduleErasure(queue: ReturnType<typeof createSystemQueue>): Promise<void> {
  await queue.upsertJobScheduler(
    'data.erase',
    { pattern: '0 3 * * *', tz: 'Asia/Kolkata' },
    { name: 'data.erase', data: {} },
  );
}

/** The jobs that tell owners their reminders are waiting (D26), on the system queue. */
export interface ReminderQueue {
  /** Runs the sweep at 9 am in India every day, the first hour reminders may be sent (FR-4.3). */
  scheduleSweep(): Promise<void>;
  /** Adds a notify job for each business; the same business and date again is dropped. */
  notify(businessIds: string[], date: string): Promise<void>;
}

export function createReminderQueue(queue: ReturnType<typeof createSystemQueue>): ReminderQueue {
  return {
    async scheduleSweep() {
      await queue.upsertJobScheduler(
        'reminders.sweep',
        { pattern: '0 9 * * *', tz: 'Asia/Kolkata' },
        { name: 'reminders.sweep', data: {} },
      );
    },
    async notify(businessIds, date) {
      await queue.addBulk(
        businessIds.map((businessId) => ({
          name: 'reminders.notify',
          data: { businessId },
          opts: { jobId: `reminders-${businessId}-${date}` },
        })),
      );
    },
  };
}

/** What the API needs to have a month explained; tests pass a fake. */
export interface InsightsQueue {
  /** Asks the worker for the text; a request already waiting is dropped. */
  explain(job: ReportJobData): Promise<void>;
}

/** On the system queue: a queue of its own would mean one more worker asking Redis for jobs all day. */
export function createInsightsQueue(queue: ReturnType<typeof createSystemQueue>): InsightsQueue {
  return {
    async explain(job) {
      await queue.add('insights.explain', job, {
        jobId: `explain-${job.businessId}-${job.month}-${job.language}`,
        // Removed at the end, so the same month can be asked for again.
        removeOnComplete: true,
        removeOnFail: true,
      });
    },
  };
}

export function createPdfQueue(base: QueueBase): PdfQueue & { close(): Promise<void> } {
  const queue = new Queue<PdfJobData | ReportJobData, unknown, 'invoice' | 'report'>(QUEUE.pdf, {
    ...base,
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
    async requestReport(job) {
      const jobId = `report-${job.businessId}-${job.month}-${job.language}`;
      await queue.add('report', job, { jobId, removeOnFail: true });
    },
    close: () => queue.close(),
  };
}

export type CaptureJobData = { businessId: string; captureId: string };

/** Attempts of one capture job; the last failed one marks the capture failed (D18). */
export const CAPTURE_JOB_ATTEMPTS = 3;

/** What the API needs from the capture queue; tests pass a fake. */
export interface CaptureQueue {
  /** Asks the worker to read the capture; one already waiting or running is not added twice. */
  request(job: CaptureJobData): Promise<void>;
}

export function createCaptureQueue(base: QueueBase): CaptureQueue & { close(): Promise<void> } {
  const queue = new Queue<CaptureJobData, unknown, 'process'>(QUEUE.capture, {
    ...base,
    defaultJobOptions: {
      attempts: CAPTURE_JOB_ATTEMPTS,
      backoff: { type: 'exponential', delay: 2_000 },
      removeOnComplete: { count: 1_000 },
      removeOnFail: { count: 1_000 },
    },
  });
  return {
    async request({ businessId, captureId }) {
      // The capture's ID is the job ID, so one capture never runs twice at once (D18).
      const previous = await queue.getJob(captureId);
      if (previous && (await previous.isFailed())) await previous.remove();
      await queue.add('process', { businessId, captureId }, { jobId: captureId });
    },
    close: () => queue.close(),
  };
}
