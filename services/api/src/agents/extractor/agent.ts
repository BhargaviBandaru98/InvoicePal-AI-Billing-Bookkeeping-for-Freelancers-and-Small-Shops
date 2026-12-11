import { z } from 'zod';
import { UNITS } from '../../data/masters.js';
import { Extraction } from '../extraction.js';
import { defineAgent, defineStep } from '../runtime.js';
import { parseBill } from './parser.js';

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
  /** Why the parser is not sure (D17); kept on the agent run, not shown to the owner. */
  unsure: z.array(z.string()),
});

/**
 * The Extractor (D17, D18). Version 1 is our own parser only; a bill it is not sure of is left for the owner to
 * finish until the AI router takes it.
 */
export const extractor = defineAgent({
  name: 'extractor',
  version: '1',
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
  },
});
