import { z } from 'zod';
import type { AiRouter, RouteCall, RouteResult } from '../ai/router.js';
import type { StepContext, StepResult } from './runtime.js';

/** Every provider is out of quota until then (D19). */
export const BusyOutput = z.object({ kind: z.literal('busy'), until: z.number().int() });

/**
 * Sends one question to the AI router. What a reply becomes is up to the step; out of quota, the caller decides
 * whether to wait (D19).
 */
export async function askRouter<T, O>(
  router: AiRouter,
  { schema, promptVersion }: { schema: z.ZodType<T>; promptVersion: string },
  call: Omit<RouteCall, 'signal'>,
  context: StepContext,
  toOutput: (reply: T) => O,
): Promise<StepResult<O | z.infer<typeof BusyOutput>>> {
  const result: RouteResult<T> = await router.route(schema, { ...call, signal: context.signal }, (failed) =>
    context.recordCall({ model: `${failed.provider}:${failed.model}`, durationMs: failed.durationMs, error: failed.error }),
  );
  if (result.kind === 'failed') throw new Error(result.error);
  if (result.kind === 'busy') return { output: result, model: null, promptVersion, tokens: null, costPaise: 0 };
  return {
    output: toOutput(result.output),
    model: `${result.provider}:${result.model}`,
    promptVersion,
    tokens: result.tokens,
    // Free tiers only (D3).
    costPaise: 0,
  };
}
