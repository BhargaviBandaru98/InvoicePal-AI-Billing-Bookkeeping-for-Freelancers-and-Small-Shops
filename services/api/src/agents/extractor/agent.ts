import { z } from 'zod';
import type { AiRouter } from '../../ai/router.js';
import { UNITS } from '../../data/masters.js';
import { Extraction } from '../extraction.js';
import { defineAgent, defineStep } from '../runtime.js';
import { checkExtraction } from './check.js';
import { parseBill } from './parser.js';
import { EXTRACTION_JSON_SCHEMA, extractInstructions, PROMPT_VERSION } from './prompt.js';

const candidate = z.object({ id: z.string(), names: z.array(z.string()).min(1) });

export const ExtractInput = z.object({
  text: z.string().min(1),
  intent: z.enum(['sale', 'expense']),
  customers: z.array(candidate),
  items: z.array(candidate.extend({ unit: z.enum(UNITS), ratePaise: z.number().int().nonnegative() })),
});
export type ExtractInput = z.infer<typeof ExtractInput>;

export const ExtractOutput = z.object({
  extraction: Extraction,
  sure: z.boolean(),
  /** Why the reading is not sure (D17); kept on the agent run, not shown to the owner. */
  unsure: z.array(z.string()),
});

export const ReadWithAiOutput = z.discriminatedUnion('kind', [
  ExtractOutput.extend({ kind: z.literal('read') }),
  /** Every provider is out of quota: the job waits until then (D19). */
  z.object({ kind: z.literal('busy'), until: z.number().int() }),
]);

/**
 * The Extractor (D17, D18, D19). Our own parser reads the bill first; only a bill it is not sure of goes to a model
 * through the AI router. Every reply is checked by the Extraction schema; the model never gets tools or phone numbers.
 */
export function createExtractor(router: AiRouter) {
  return defineAgent({
    name: 'extractor',
    version: '2',
    steps: {
      extract: defineStep({
        name: 'extract',
        captureStep: 'extracting',
        input: ExtractInput,
        output: ExtractOutput,
        timeoutMs: 45_000,
        retries: 1,
        async run(input) {
          const { extraction, sure, unsure } = parseBill(input);
          return { output: { extraction, sure, unsure }, model: null, promptVersion: null, tokens: null, costPaise: 0 };
        },
      }),
      readWithAi: defineStep({
        name: 'readWithAi',
        captureStep: 'extracting',
        input: ExtractInput,
        output: ReadWithAiOutput,
        timeoutMs: 45_000,
        // One more try with the error, then the owner finishes the bill (requirements section 7).
        retries: 1,
        async run(input, context) {
          const result = await router.route(
            Extraction,
            {
              instructions: extractInstructions(input.intent, context.retryReason),
              input: input.text,
              jsonSchema: EXTRACTION_JSON_SCHEMA,
              mask: {
                customerNames: input.customers.flatMap((c) => c.names),
                itemNames: input.items.flatMap((i) => i.names),
              },
              signal: context.signal,
            },
            (call) => context.recordCall({ model: `${call.provider}:${call.model}`, durationMs: call.durationMs, error: call.error }),
          );
          if (result.kind === 'failed') throw new Error(result.error);
          if (result.kind === 'busy') {
            return { output: result, model: null, promptVersion: PROMPT_VERSION, tokens: null, costPaise: 0 };
          }
          // The owner chose sale or expense; the model does not change it.
          const extraction = { ...result.output, intent: input.intent };
          const { sure, unsure } = checkExtraction(extraction, input.customers, input.items);
          return {
            output: { kind: 'read' as const, extraction, sure, unsure },
            model: `${result.provider}:${result.model}`,
            promptVersion: PROMPT_VERSION,
            tokens: result.tokens,
            // Free tiers only (D3).
            costPaise: 0,
          };
        },
      }),
    },
  });
}

export type Extractor = ReturnType<typeof createExtractor>;
