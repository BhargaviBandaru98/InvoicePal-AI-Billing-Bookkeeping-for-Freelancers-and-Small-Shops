import { z } from 'zod';
import type { AiRouter, RouteCall, RouteResult } from '../../ai/router.js';
import type { SpeechRouter } from '../../ai/speech.js';
import { readCaptureFileKey } from '../../files/capture-files.js';
import type { FileStore } from '../../files/store.js';
import { UNITS } from '../../data/masters.js';
import { Extraction } from '../extraction.js';
import { defineAgent, defineStep, type StepContext, type StepResult } from '../runtime.js';
import { checkExtraction, doubtLineAmounts } from './check.js';
import { parseBill } from './parser.js';
import { EXTRACTION_JSON_SCHEMA, extractInstructions, PROMPT_VERSION } from './prompt.js';

const candidate = z.object({ id: z.string(), names: z.array(z.string()).min(1) });

/** The business's customers and items to match names against (D17); names only, never phone numbers. */
const Lists = z.object({
  intent: z.enum(['sale', 'expense']),
  customers: z.array(candidate),
  items: z.array(candidate.extend({ unit: z.enum(UNITS), ratePaise: z.number().int().nonnegative() })),
});

export const ExtractInput = Lists.extend({ text: z.string().min(1) });
export type ExtractInput = z.infer<typeof ExtractInput>;

export const PhotoInput = Lists.extend({ fileKey: z.string().min(1) });
export const FileInput = z.object({ fileKey: z.string().min(1) });

export const ExtractOutput = z.object({
  extraction: Extraction,
  sure: z.boolean(),
  /** Why the reading is not sure (D17); kept on the agent run, not shown to the owner. */
  unsure: z.array(z.string()),
});

/** Every provider is out of quota: the job waits until then (D19). */
const BusyOutput = z.object({ kind: z.literal('busy'), until: z.number().int() });

export const ReadWithAiOutput = z.discriminatedUnion('kind', [ExtractOutput.extend({ kind: z.literal('read') }), BusyOutput]);
export const TranscribeOutput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('heard'), text: z.string().min(1) }),
  BusyOutput,
]);

type ReadResult = StepResult<z.infer<typeof ReadWithAiOutput>>;

/** A voice note or photo from storage, with the type its key names (D20). */
async function loadFile(files: FileStore, fileKey: string) {
  const named = readCaptureFileKey(fileKey);
  if (!named) throw new Error('not a capture file key');
  const bytes = await files.get(fileKey);
  if (!bytes) throw new Error('file missing from storage');
  return { bytes, contentType: named.contentType, fileName: fileKey.slice(fileKey.lastIndexOf('/') + 1) };
}

/** Sends one reading to the AI router and checks the reply against the business's lists. */
async function readWithRouter(
  router: AiRouter,
  input: z.infer<typeof Lists>,
  call: Omit<RouteCall, 'jsonSchema' | 'mask' | 'signal'>,
  context: StepContext,
): Promise<ReadResult> {
  const result: RouteResult<Extraction> = await router.route(
    Extraction,
    {
      ...call,
      jsonSchema: EXTRACTION_JSON_SCHEMA,
      mask: { customerNames: input.customers.flatMap((c) => c.names), itemNames: input.items.flatMap((i) => i.names) },
      signal: context.signal,
    },
    (failed) => context.recordCall({ model: `${failed.provider}:${failed.model}`, durationMs: failed.durationMs, error: failed.error }),
  );
  if (result.kind === 'failed') throw new Error(result.error);
  if (result.kind === 'busy') return { output: result, model: null, promptVersion: PROMPT_VERSION, tokens: null, costPaise: 0 };
  // The owner chose sale or expense; the model does not change it.
  const extraction = doubtLineAmounts({ ...result.output, intent: input.intent }, input.items);
  const { sure, unsure } = checkExtraction(extraction, input.customers, input.items);
  return {
    output: { kind: 'read' as const, extraction, sure, unsure },
    model: `${result.provider}:${result.model}`,
    promptVersion: PROMPT_VERSION,
    tokens: result.tokens,
    // Free tiers only (D3).
    costPaise: 0,
  };
}

/**
 * The Extractor (D17 to D20). A voice note is turned into text first; our own parser reads the text, and only a bill
 * it is not sure of goes to a model through the AI router. A photo goes to a model that reads images, on a provider
 * that does not use our data. Every reply is checked by a schema; a model never gets tools or phone numbers.
 */
export function createExtractor(deps: { router: AiRouter; speech: SpeechRouter; files: FileStore }) {
  const { router, speech, files } = deps;
  return defineAgent({
    name: 'extractor',
    version: '4',
    steps: {
      transcribe: defineStep({
        name: 'transcribe',
        captureStep: 'transcribing',
        input: FileInput,
        output: TranscribeOutput,
        timeoutMs: 90_000,
        retries: 1,
        async run(input, context) {
          const file = await loadFile(files, input.fileKey);
          const result = await speech.transcribe(file, context.signal, (failed) =>
            context.recordCall({ model: `${failed.provider}:${failed.model}`, durationMs: failed.durationMs, error: failed.error }),
          );
          if (result.kind === 'failed') throw new Error(result.error);
          if (result.kind === 'busy') return { output: result, model: null, promptVersion: null, tokens: null, costPaise: 0 };
          if (result.text === '') throw new Error('nothing was heard');
          return {
            output: { kind: 'heard' as const, text: result.text },
            model: `${result.provider}:${result.model}`,
            promptVersion: null,
            tokens: null,
            costPaise: 0,
          };
        },
      }),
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
        run: (input, context) =>
          readWithRouter(router, input, { instructions: extractInstructions(input.intent, context.retryReason), input: input.text }, context),
      }),
      readPhoto: defineStep({
        name: 'readPhoto',
        captureStep: 'extracting',
        input: PhotoInput,
        output: ReadWithAiOutput,
        timeoutMs: 60_000,
        retries: 1,
        async run(input, context) {
          const { bytes, contentType } = await loadFile(files, input.fileKey);
          return readWithRouter(
            router,
            input,
            {
              instructions: extractInstructions(input.intent, context.retryReason, 'photo'),
              input: 'Read the bill in this photo.',
              image: { bytes, contentType },
            },
            context,
          );
        },
      }),
    },
  });
}

export type Extractor = ReturnType<typeof createExtractor>;
