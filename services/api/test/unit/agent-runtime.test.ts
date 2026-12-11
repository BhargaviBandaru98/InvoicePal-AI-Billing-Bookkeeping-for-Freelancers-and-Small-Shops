import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineAgent, defineStep, runStep, type StepContext } from '../../src/agents/runtime.js';
import { memoryRuns } from '../fakes.js';

const target = { businessId: 'b1', captureId: 'c1', jobId: 'c1' };

/** A step whose answers are scripted per try; records the context it was given. */
function scripted(answers: ((context: StepContext) => Promise<unknown>)[], timeoutMs = 1_000) {
  const seen: StepContext[] = [];
  const step = defineStep({
    name: 'double',
    captureStep: 'extracting',
    input: z.object({ n: z.number() }),
    output: z.object({ doubled: z.number() }),
    timeoutMs,
    retries: answers.length - 1,
    async run(_input, context) {
      seen.push(context);
      const output = await answers[context.attempt]!(context);
      return { output: output as { doubled: number }, model: 'test-model', promptVersion: 'p1', tokens: 12, costPaise: 0 };
    },
  });
  return { step, seen, agent: defineAgent({ name: 'tester', version: '3', steps: { double: step } }) };
}

describe('agent runtime (D18)', () => {
  it('runs a step, checks its output and saves one run record', async () => {
    const { agent, step } = scripted([async () => ({ doubled: 4 })]);
    const runs = memoryRuns();
    let clock = 1_000;
    const outcome = await runStep(agent, step, { n: 2 }, target, runs, () => (clock += 25));
    expect(outcome).toEqual({ ok: true, output: { doubled: 4 } });
    expect(runs.runs).toEqual([
      {
        businessId: 'b1',
        agent: 'tester',
        version: '3',
        step: 'double',
        captureId: 'c1',
        jobId: 'c1',
        model: 'test-model',
        promptVersion: 'p1',
        output: { doubled: 4 },
        tokens: 12,
        costPaise: 0,
        durationMs: 25,
        error: null,
      },
    ]);
  });

  it('retries an output that fails its schema, giving the retry the error but never the values', async () => {
    const { agent, step, seen } = scripted([async () => ({ doubled: 'four' }), async () => ({ doubled: 4 })]);
    const runs = memoryRuns();
    const outcome = await runStep(agent, step, { n: 2 }, target, runs);
    expect(outcome).toEqual({ ok: true, output: { doubled: 4 } });
    expect(seen.map((c) => [c.attempt, c.retryReason])).toEqual([
      [0, null],
      [1, expect.stringMatching(/^not valid: doubled: /)],
    ]);
    expect(seen[1]!.retryReason).not.toContain('four');
    expect(runs.runs.map((r) => [r.error === null, r.output])).toEqual([
      [false, null],
      [true, { doubled: 4 }],
    ]);
  });

  it('rejects input that fails its schema before the step runs', async () => {
    const { agent, step, seen } = scripted([async () => ({ doubled: 4 })]);
    const outcome = await runStep(agent, step, { n: 'two' }, target, memoryRuns());
    expect(outcome).toEqual({ ok: false, error: expect.stringMatching(/^not valid: n: /) });
    expect(seen).toEqual([]);
  });

  it('stops a step at its timeout, aborts its signal, and fails after the last retry', async () => {
    const signals: AbortSignal[] = [];
    const slow = (context: StepContext) => {
      signals.push(context.signal);
      return new Promise<unknown>(() => {});
    };
    const { agent, step } = scripted([slow, slow], 20);
    const runs = memoryRuns();
    const outcome = await runStep(agent, step, { n: 2 }, target, runs);
    expect(outcome).toEqual({ ok: false, error: 'timed out after 20 ms' });
    expect(signals.map((s) => s.aborted)).toEqual([true, true]);
    expect(runs.runs.map((r) => r.error)).toEqual(['timed out after 20 ms', 'timed out after 20 ms']);
  });

  it('fails the job, without trying the step again, when the run record cannot be saved', async () => {
    const { agent, step, seen } = scripted([async () => ({ doubled: 4 }), async () => ({ doubled: 4 })]);
    const broken = { record: async () => Promise.reject(new Error('database down')) };
    await expect(runStep(agent, step, { n: 2 }, target, broken)).rejects.toThrow('database down');
    expect(seen).toHaveLength(1);
  });

  it('records each model call a step reports as failed, besides the try itself (D19)', async () => {
    const { agent, step } = scripted([
      async (context) => {
        await context.recordCall({ model: 'groq:m', durationMs: 7, error: 'groq: rate limited' });
        return { doubled: 4 };
      },
    ]);
    const runs = memoryRuns();
    expect(await runStep(agent, step, { n: 2 }, target, runs)).toEqual({ ok: true, output: { doubled: 4 } });
    expect(runs.runs.map((r) => [r.model, r.durationMs, r.error, r.output])).toEqual([
      ['groq:m', 7, 'groq: rate limited', null],
      ['test-model', expect.any(Number), null, { doubled: 4 }],
    ]);
  });

  it('fails the job, not the step, when a call record from inside the step cannot be saved', async () => {
    const { agent, step, seen } = scripted([
      async (context) => {
        await context.recordCall({ model: 'groq:m', durationMs: 7, error: 'groq: HTTP 500' });
        return { doubled: 4 };
      },
      async () => ({ doubled: 4 }),
    ]);
    const broken = { record: async () => Promise.reject(new Error('database down')) };
    await expect(runStep(agent, step, { n: 2 }, target, broken)).rejects.toThrow('database down');
    expect(seen).toHaveLength(1);
  });
});
