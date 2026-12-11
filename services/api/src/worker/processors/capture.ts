import { DelayedError, type Job } from 'bullmq';
import { createExtractor, type ExtractInput } from '../../agents/extractor/agent.js';
import { runStep } from '../../agents/runtime.js';
import type { AiUsage } from '../../ai/quota.js';
import type { AiRouter } from '../../ai/router.js';
import type { AgentRunStore } from '../../data/agent-runs.js';
import type { CaptureStore } from '../../data/captures.js';
import type { MasterStore } from '../../data/masters.js';
import { CAPTURE_JOB_ATTEMPTS, type CaptureJobData } from '../../queue/queues.js';

/** The AI capture switch and each business's daily AI captures (D19). */
export type AiSettings = { router: AiRouter; usage: AiUsage; enabled: boolean; dailyLimit: number };

export type CaptureDeps = {
  captures: CaptureStore;
  masters: MasterStore;
  runs: AgentRunStore;
  ai: AiSettings;
  clock?: () => number;
};

export type CaptureResult =
  | { status: 'ready'; sure: boolean }
  | { status: 'failed' }
  /** Every AI provider is out of quota: the job waits until then (D19). */
  | { status: 'waiting'; until: number }
  | { skipped: 'not_found' | 'done' };

/** May this capture go to a model? The switch, a provider with a key, and the business's captures today. */
async function mayUseAi(ai: AiSettings, businessId: string, captureId: string, now: number): Promise<boolean> {
  return ai.enabled && ai.router.available && (await ai.usage.claim(businessId, captureId, ai.dailyLimit, now));
}

/**
 * Reads one capture with the agents, step by step (D18, D19): our parser first, then a model for a bill the parser is
 * not sure of. Each step's result is saved before the next one starts, so a job that runs again skips what is done;
 * a capture already ready or failed is left alone.
 */
export async function processCapture(deps: CaptureDeps, job: CaptureJobData & { jobId: string | null }): Promise<CaptureResult> {
  const { businessId, captureId } = job;
  const clock = deps.clock ?? Date.now;
  const capture = await deps.captures.get(businessId, captureId);
  if (!capture) return { skipped: 'not_found' };
  if (capture.status === 'ready' || capture.status === 'failed') return { skipped: 'done' };

  const extractor = createExtractor(deps.ai.router);
  const target = { businessId, captureId, jobId: job.jobId };
  let input: ExtractInput | null = null;
  const inputOnce = async (): Promise<ExtractInput> => {
    if (input) return input;
    const names = await deps.masters.namesForMatching(businessId);
    return (input = {
      text: capture.text ?? '',
      intent: capture.intent,
      customers: names.customers.map((c) => ({ id: c.id, names: [c.name] })),
      items: names.items.map((i) => ({ id: i.id, names: [i.name, ...i.aliases], unit: i.unit, ratePaise: i.ratePaise })),
    });
  };

  let sure = capture.extraction === null ? null : capture.sure;
  let by = capture.extractedBy;
  if (sure === null) {
    const step = extractor.steps.extract;
    if (!(await deps.captures.startStep(businessId, captureId, step.captureStep))) return { skipped: 'done' };
    const outcome = await runStep(extractor, step, await inputOnce(), target, deps.runs, clock);
    if (!outcome.ok) {
      await deps.captures.fail(businessId, captureId, 'extraction_failed');
      return { status: 'failed' };
    }
    await deps.captures.saveExtraction(businessId, captureId, outcome.output.extraction, outcome.output.sure, 'parser');
    sure = outcome.output.sure;
    by = 'parser';
  }

  if (!sure && by === 'parser' && (await mayUseAi(deps.ai, businessId, captureId, clock()))) {
    const step = extractor.steps.readWithAi;
    if (!(await deps.captures.startStep(businessId, captureId, step.captureStep))) return { skipped: 'done' };
    const outcome = await runStep(extractor, step, await inputOnce(), target, deps.runs, clock);
    // A model that failed after its retry leaves our parser's reading for the owner to finish.
    if (outcome.ok) {
      const read = outcome.output;
      if (read.kind === 'busy') {
        await deps.captures.waitForAi(businessId, captureId, new Date(read.until));
        return { status: 'waiting', until: read.until };
      }
      await deps.captures.saveExtraction(businessId, captureId, read.extraction, read.sure, 'ai');
      sure = read.sure;
    }
  }

  await deps.captures.finish(businessId, captureId);
  return { status: 'ready', sure: sure === true };
}

export function captureProcessor(deps: CaptureDeps) {
  return async (job: Job<CaptureJobData>, token?: string): Promise<CaptureResult> => {
    let result: CaptureResult;
    try {
      result = await processCapture(deps, { ...job.data, jobId: job.id ?? null });
    } catch (err) {
      // A database or Redis error: BullMQ tries again; after the last try the owner is told to type the bill.
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? CAPTURE_JOB_ATTEMPTS)) {
        await deps.captures.fail(job.data.businessId, job.data.captureId, 'processing_failed').catch(() => false);
      }
      throw err;
    }
    if ('status' in result && result.status === 'waiting') {
      // Back in the queue until a provider's quota resets; this is not a failed attempt.
      await job.moveToDelayed(result.until, token);
      throw new DelayedError();
    }
    return result;
  };
}
