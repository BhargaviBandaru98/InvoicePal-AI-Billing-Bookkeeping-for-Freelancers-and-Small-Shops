import type { z } from 'zod';
import type { AgentRunStore } from '../data/agent-runs.js';
import type { CaptureStep } from '../data/captures.js';

// The agent runtime (requirements section 7, D18): an agent is a named, versioned list of steps; the runner checks
// each step's input and output against its schemas, stops it at its timeout, retries it with the previous error,
// and saves one agentRuns record per attempt.

export type StepContext = {
  /** 0 for the first try. */
  attempt: number;
  /** Why the previous try failed, for a model to correct itself; null on the first try. */
  retryReason: string | null;
  /** Aborted when the step's time is up. */
  signal: AbortSignal;
  /**
   * Saves an agentRuns record for a model call inside this try that did not give the answer (D19: every call is
   * measured per provider); the try's own record is saved by the runner.
   */
  recordCall(call: { model: string; durationMs: number; error: string }): Promise<void>;
};

/** What a step returns besides its output, for the agentRuns record. */
export type StepResult<O> = {
  output: O;
  /** The model that answered; null when our own code did the step. */
  model: string | null;
  promptVersion: string | null;
  tokens: number | null;
  costPaise: number;
};

export type StepDefinition<I, O, C extends CaptureStep | null = CaptureStep | null> = {
  name: string;
  /** What the progress screen shows while the step runs; null for an agent that does not read captures. */
  captureStep: C;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  timeoutMs: number;
  /** Tries after the first. */
  retries: number;
  run(input: I, context: StepContext): Promise<StepResult<O>>;
};

/** A step as the runner sees it: input and output are checked against the step's schemas when it runs. */
export type Step<O, C extends CaptureStep | null = CaptureStep | null> = Pick<
  StepDefinition<unknown, O, C>,
  'name' | 'captureStep' | 'timeoutMs' | 'retries'
> & {
  run(input: unknown, context: StepContext): Promise<StepResult<O>>;
};

export function defineStep<I, O, C extends CaptureStep | null>(definition: StepDefinition<I, O, C>): Step<O, C> {
  return {
    name: definition.name,
    captureStep: definition.captureStep,
    timeoutMs: definition.timeoutMs,
    retries: definition.retries,
    async run(input, context) {
      const result = await definition.run(definition.input.parse(input), context);
      return { ...result, output: definition.output.parse(result.output) };
    },
  };
}

export type Agent<S extends Record<string, Step<unknown>>> = { name: string; version: string; steps: S };

export const defineAgent = <S extends Record<string, Step<unknown>>>(agent: Agent<S>): Agent<S> => agent;

export type RunTarget = { businessId: string; captureId: string | null; jobId: string | null };

export type StepOutcome<O> = { ok: true; output: O } | { ok: false; error: string };

class TimedOut extends Error {}

/** A safe one-line reason: schema errors name the fields, never the values. */
function reasonOf(err: unknown): string {
  if (err instanceof TimedOut) return err.message;
  if (typeof err === 'object' && err !== null && 'issues' in err && Array.isArray(err.issues)) {
    return `not valid: ${(err.issues as { path: unknown[]; message: string }[])
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ')}`;
  }
  return err instanceof Error ? err.message.slice(0, 300) : 'step failed';
}

/**
 * Runs one step with its timeout and retries, saving an agentRuns record for every try. A failed save of the
 * record fails the job (it is retried and resumes), so no step runs without a trace.
 */
export async function runStep<O>(
  agent: { name: string; version: string },
  step: Step<O>,
  input: unknown,
  target: RunTarget,
  runs: AgentRunStore,
  clock: () => number = Date.now,
): Promise<StepOutcome<O>> {
  let retryReason: string | null = null;
  for (let attempt = 0; attempt <= step.retries; attempt++) {
    const controller = new AbortController();
    const started = clock();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new TimedOut(`timed out after ${step.timeoutMs} ms`));
      }, step.timeoutMs);
    });
    const record = (fields: { output: unknown; error: string | null } & Partial<Omit<StepResult<O>, 'output'>>) =>
      runs.record(target.businessId, {
        agent: agent.name,
        version: agent.version,
        step: step.name,
        captureId: target.captureId,
        jobId: target.jobId,
        model: fields.model ?? null,
        promptVersion: fields.promptVersion ?? null,
        output: fields.output,
        tokens: fields.tokens ?? null,
        costPaise: fields.costPaise ?? 0,
        durationMs: clock() - started,
        error: fields.error,
      });
    // A record that cannot be saved fails the job, also from inside a step, never only the step.
    let recordFailed: { err: unknown } | null = null;
    const recordCall: StepContext['recordCall'] = async (call) => {
      await runs.record(target.businessId, {
        agent: agent.name,
        version: agent.version,
        step: step.name,
        captureId: target.captureId,
        jobId: target.jobId,
        model: call.model,
        promptVersion: null,
        output: null,
        tokens: null,
        costPaise: 0,
        durationMs: call.durationMs,
        error: call.error,
      }).catch((err: unknown) => {
        recordFailed ??= { err };
        throw err;
      });
    };
    let result: StepResult<O> | null = null;
    try {
      const context = { attempt, retryReason, signal: controller.signal, recordCall };
      result = await Promise.race([step.run(input, context), timeout]);
    } catch (err) {
      retryReason = reasonOf(err);
    } finally {
      clearTimeout(timer);
    }
    // Outside the try: a record that cannot be saved fails the job, it is not taken as the step failing.
    // Set by recordCall during the try; TypeScript cannot see that through the closure.
    const failedSave = recordFailed as { err: unknown } | null;
    if (failedSave) throw failedSave.err;
    if (result) {
      await record({ ...result, error: null });
      return { ok: true, output: result.output };
    }
    await record({ output: null, error: retryReason });
  }
  return { ok: false, error: retryReason ?? 'step failed' };
}
