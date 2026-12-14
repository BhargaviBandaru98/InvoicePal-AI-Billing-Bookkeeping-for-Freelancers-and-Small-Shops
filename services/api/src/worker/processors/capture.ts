import { DelayedError, type Job } from 'bullmq';
import type { Extraction } from '../../agents/extraction.js';
import { createExtractor } from '../../agents/extractor/agent.js';
import { createLedger } from '../../agents/ledger/agent.js';
import { leftovers } from '../../agents/ledger/draft.js';
import { runStep } from '../../agents/runtime.js';
import type { AiUsage } from '../../ai/quota.js';
import type { AiRouter } from '../../ai/router.js';
import type { SpeechRouter } from '../../ai/speech.js';
import type { AccountStore } from '../../data/accounts.js';
import type { AgentRunStore } from '../../data/agent-runs.js';
import type { CaptureStore } from '../../data/captures.js';
import type { ExpenseStore } from '../../data/expenses.js';
import type { MasterStore } from '../../data/masters.js';
import type { InvoiceStore } from '../../data/invoices.js';
import { indiaDate } from '../../domain/invoice.js';
import type { FileStore } from '../../files/store.js';
import { CAPTURE_JOB_ATTEMPTS, type CaptureJobData } from '../../queue/queues.js';

/** The AI router, speech-to-text, the AI capture switch and each business's daily AI captures (D19, D20). */
export type AiSettings = { router: AiRouter; speech: SpeechRouter; usage: AiUsage; enabled: boolean; dailyLimit: number };

export type CaptureDeps = {
  captures: CaptureStore;
  masters: MasterStore;
  runs: AgentRunStore;
  files: FileStore;
  /** For the Ledger agent's draft invoice (D21). */
  accounts: Pick<AccountStore, 'getBusiness'>;
  invoices: Pick<InvoiceStore, 'createDraft'>;
  /** Who the shop has paid before, to name a vendor as it already does (D30). */
  expenses: Pick<ExpenseStore, 'vendors'>;
  ai: AiSettings;
  clock?: () => number;
};

export type CaptureResult =
  | { status: 'ready'; sure: boolean }
  | { status: 'failed' }
  /** Every AI provider is out of quota: the job waits until then (D19). */
  | { status: 'waiting'; until: number }
  | { skipped: 'not_found' | 'done' };

/** May this capture go to a model? The switch, a provider for the task, and the business's captures today. */
async function mayUseAi(ai: AiSettings, available: boolean, businessId: string, captureId: string, now: number): Promise<boolean> {
  return ai.enabled && available && (await ai.usage.claim(businessId, captureId, ai.dailyLimit, now));
}

/**
 * Reads one capture with the agents, step by step (D18 to D20): a voice note is turned into text, then our parser
 * reads the text and a model reads a bill the parser is not sure of; a photo goes to a model that reads images.
 * An expense is read by a model only, as date, vendor and amount, for the owner's form (D30, D31).
 * Each step's result is saved before the next one starts, so a job that runs again skips what is done; a capture
 * already ready or failed is left alone.
 */
export async function processCapture(deps: CaptureDeps, job: CaptureJobData & { jobId: string | null }): Promise<CaptureResult> {
  const { businessId, captureId } = job;
  const clock = deps.clock ?? Date.now;
  const capture = await deps.captures.get(businessId, captureId);
  if (!capture) return { skipped: 'not_found' };
  if (capture.status === 'ready' || capture.status === 'failed') return { skipped: 'done' };

  const extractor = createExtractor({ router: deps.ai.router, speech: deps.ai.speech, files: deps.files });
  const target = { businessId, captureId, jobId: job.jobId };
  const lists = async () => {
    const names = await deps.masters.namesForMatching(businessId);
    return {
      intent: capture.intent,
      customers: names.customers.map((c) => ({ id: c.id, names: [c.name] })),
      items: names.items.map((i) => ({ id: i.id, names: [i.name, ...i.aliases], unit: i.unit, ratePaise: i.ratePaise })),
    };
  };
  const startStep = (step: { captureStep: Parameters<CaptureStore['startStep']>[2] }) =>
    deps.captures.startStep(businessId, captureId, step.captureStep);
  const wait = async (until: number): Promise<CaptureResult> => {
    await deps.captures.waitForAi(businessId, captureId, new Date(until));
    return { status: 'waiting', until };
  };

  /**
   * The Ledger agent (D21) on a sale's final reading: match by code, by a model only for names code could not match,
   * then the draft invoice. An expense gets no draft (D30). A step that fails leaves the capture ready
   * with its reading, for the owner to bill by hand. False when the capture was finished elsewhere meanwhile.
   */
  const draftSale = async (extraction: Extraction | null): Promise<boolean> => {
    if (capture.intent !== 'sale' || extraction === null || capture.invoiceId !== null) return true;
    const ledger = createLedger({ router: deps.ai.router, accounts: deps.accounts, masters: deps.masters, invoices: deps.invoices, clock });
    if (!(await startStep(ledger.steps.match))) return false;
    const { customers, items } = await lists();
    const matched = await runStep(ledger, ledger.steps.match, { extraction, customers, items }, target, deps.runs, clock);
    if (!matched.ok) return true;
    let matching = matched.output;
    const left = leftovers(extraction, matching);
    if (
      (left.customer !== null || left.items.length > 0) &&
      (await mayUseAi(deps.ai, deps.ai.router.hasPrivate, businessId, captureId, clock()))
    ) {
      const step = ledger.steps.matchWithAi;
      const byAi = await runStep(ledger, step, { extraction, customers, items, matching }, target, deps.runs, clock);
      // Busy or failed: the draft is made with what code matched, never waiting.
      if (byAi.ok && byAi.output.kind === 'matched') matching = byAi.output.matching;
    }
    if (!(await startStep(ledger.steps.draft))) return false;
    const drafted = await runStep(ledger, ledger.steps.draft, { businessId, captureId, extraction, matching }, target, deps.runs, clock);
    if (drafted.ok) await deps.captures.saveDraft(businessId, captureId, drafted.output.invoiceId, drafted.output.flags);
    return true;
  };

  /**
   * The photo of a purchase bill (D30), or with text, a note about an expense (D31): its date, vendor, amount and GST,
   * for the owner to check and save. Not read: the owner enters the expense, and it keeps the photo.
   */
  const readExpense = async (text: string | null): Promise<CaptureResult> => {
    let sure = capture.sure === true;
    const { router } = deps.ai;
    const canRead = text === null ? router.readsPhotos : router.available;
    if (capture.expense === null && (await mayUseAi(deps.ai, canRead, businessId, captureId, clock()))) {
      const { readExpense: photo, readExpenseNote: note } = extractor.steps;
      if (!(await startStep(text === null ? photo : note))) return { skipped: 'done' };
      const vendors = (await deps.expenses.vendors(businessId)).map((v) => v.name);
      const input = { vendors, today: indiaDate(new Date(clock())) };
      const outcome =
        text === null
          ? await runStep(extractor, photo, { ...input, fileKey: capture.fileKey }, target, deps.runs, clock)
          : await runStep(extractor, note, { ...input, text }, target, deps.runs, clock);
      if (outcome.ok) {
        const read = outcome.output;
        if (read.kind === 'busy') return wait(read.until);
        await deps.captures.saveExpense(businessId, captureId, read.expense, read.sure);
        sure = read.sure;
      }
    }
    await deps.captures.finish(businessId, captureId);
    return { status: 'ready', sure };
  };

  if (capture.kind === 'image' && capture.intent === 'expense') return readExpense(null);

  // A photo (D20): a model that reads images, on a provider that does not use our data; otherwise the owner enters
  // the bill from the photo.
  if (capture.kind === 'image') {
    let sure = capture.sure === true;
    let extraction = capture.extraction;
    if (capture.extractedBy === null && (await mayUseAi(deps.ai, deps.ai.router.readsPhotos, businessId, captureId, clock()))) {
      const step = extractor.steps.readPhoto;
      if (!(await startStep(step))) return { skipped: 'done' };
      const outcome = await runStep(extractor, step, { ...(await lists()), fileKey: capture.fileKey }, target, deps.runs, clock);
      if (outcome.ok) {
        const read = outcome.output;
        if (read.kind === 'busy') return wait(read.until);
        await deps.captures.saveExtraction(businessId, captureId, read.extraction, read.sure, 'ai');
        sure = read.sure;
        extraction = read.extraction;
      }
    }
    if (!(await draftSale(extraction))) return { skipped: 'done' };
    await deps.captures.finish(businessId, captureId);
    return { status: 'ready', sure };
  }

  // A voice note (D4, D20) is turned into text once; it needs AI, so without it the owner types the bill.
  let text = capture.kind === 'text' ? capture.text : capture.transcript;
  if (capture.kind === 'audio' && text === null) {
    if (!(await mayUseAi(deps.ai, deps.ai.speech.available, businessId, captureId, clock()))) {
      await deps.captures.fail(businessId, captureId, 'ai_unavailable');
      return { status: 'failed' };
    }
    const step = extractor.steps.transcribe;
    if (!(await startStep(step))) return { skipped: 'done' };
    const outcome = await runStep(
      extractor,
      step,
      { fileKey: capture.fileKey, language: capture.language },
      target,
      deps.runs,
      clock,
    );
    if (!outcome.ok) {
      await deps.captures.fail(businessId, captureId, 'transcription_failed');
      return { status: 'failed' };
    }
    const heard = outcome.output;
    if (heard.kind === 'busy') return wait(heard.until);
    await deps.captures.saveTranscript(businessId, captureId, heard.text);
    text = heard.text;
  }

  if (capture.intent === 'expense' && text !== null) return readExpense(text);

  let sure = capture.extraction === null ? null : capture.sure;
  let by = capture.extractedBy;
  let extraction = capture.extraction;
  if (sure === null) {
    const step = extractor.steps.extract;
    if (!(await startStep(step))) return { skipped: 'done' };
    const outcome = await runStep(extractor, step, { ...(await lists()), text }, target, deps.runs, clock);
    if (!outcome.ok) {
      await deps.captures.fail(businessId, captureId, 'extraction_failed');
      return { status: 'failed' };
    }
    await deps.captures.saveExtraction(businessId, captureId, outcome.output.extraction, outcome.output.sure, 'parser');
    sure = outcome.output.sure;
    by = 'parser';
    extraction = outcome.output.extraction;
  }

  if (!sure && by === 'parser' && (await mayUseAi(deps.ai, deps.ai.router.available, businessId, captureId, clock()))) {
    const step = extractor.steps.readWithAi;
    if (!(await startStep(step))) return { skipped: 'done' };
    const outcome = await runStep(extractor, step, { ...(await lists()), text }, target, deps.runs, clock);
    // A model that failed after its retry leaves our parser's reading for the owner to finish.
    if (outcome.ok) {
      const read = outcome.output;
      if (read.kind === 'busy') return wait(read.until);
      await deps.captures.saveExtraction(businessId, captureId, read.extraction, read.sure, 'ai');
      sure = read.sure;
      extraction = read.extraction;
    }
  }

  if (!(await draftSale(extraction))) return { skipped: 'done' };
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
        // So the Agent runs page shows it too (D23); Sentry has the error itself.
        const run = { agent: 'capture', version: '1', step: 'job', captureId: job.data.captureId, jobId: job.id ?? null };
        const error = `processing_failed: ${err instanceof Error ? err.name : 'unknown error'}`;
        await deps.runs
          .record(job.data.businessId, { ...run, model: null, promptVersion: null, output: null, tokens: null, costPaise: 0, durationMs: 0, error })
          .catch(() => undefined);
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
