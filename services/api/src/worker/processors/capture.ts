import type { Job } from 'bullmq';
import { extractor, type ExtractInput } from '../../agents/extractor/agent.js';
import { runStep } from '../../agents/runtime.js';
import type { AgentRunStore } from '../../data/agent-runs.js';
import type { CaptureStore } from '../../data/captures.js';
import type { MasterStore } from '../../data/masters.js';
import { CAPTURE_JOB_ATTEMPTS, type CaptureJobData } from '../../queue/queues.js';

export type CaptureDeps = { captures: CaptureStore; masters: MasterStore; runs: AgentRunStore };

export type CaptureResult =
  | { status: 'ready'; sure: boolean }
  | { status: 'failed' }
  | { skipped: 'not_found' | 'done' };

/**
 * Reads one capture with the agents, step by step (D18). Each step's result is saved before the next one starts,
 * so a job that runs again skips what is done; a capture already ready or failed is left alone.
 */
export async function processCapture(deps: CaptureDeps, job: CaptureJobData & { jobId: string | null }): Promise<CaptureResult> {
  const { businessId, captureId } = job;
  const capture = await deps.captures.get(businessId, captureId);
  if (!capture) return { skipped: 'not_found' };
  if (capture.status === 'ready' || capture.status === 'failed') return { skipped: 'done' };

  let sure = capture.extraction === null ? null : capture.sure;
  if (sure === null) {
    const step = extractor.steps.extract;
    if (!(await deps.captures.startStep(businessId, captureId, step.captureStep))) return { skipped: 'done' };
    const names = await deps.masters.namesForMatching(businessId);
    const input: ExtractInput = {
      text: capture.text ?? '',
      intent: capture.intent,
      customers: names.customers.map((c) => ({ id: c.id, names: [c.name] })),
      items: names.items.map((i) => ({ id: i.id, names: [i.name, ...i.aliases], unit: i.unit, ratePaise: i.ratePaise })),
    };
    const outcome = await runStep(extractor, step, input, { businessId, captureId, jobId: job.jobId }, deps.runs);
    if (!outcome.ok) {
      await deps.captures.fail(businessId, captureId, 'extraction_failed');
      return { status: 'failed' };
    }
    await deps.captures.saveExtraction(businessId, captureId, outcome.output.extraction, outcome.output.sure);
    sure = outcome.output.sure;
  }

  await deps.captures.finish(businessId, captureId);
  return { status: 'ready', sure };
}

export function captureProcessor(deps: CaptureDeps) {
  return async (job: Job<CaptureJobData>): Promise<CaptureResult> => {
    try {
      return await processCapture(deps, { ...job.data, jobId: job.id ?? null });
    } catch (err) {
      // A database or Redis error: BullMQ tries again; after the last try the owner is told to type the bill.
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? CAPTURE_JOB_ATTEMPTS)) {
        await deps.captures.fail(job.data.businessId, job.data.captureId, 'processing_failed').catch(() => false);
      }
      throw err;
    }
  };
}
