import { z } from 'zod';
import type { AiRouter, RouteCall, RouteResult } from '../../ai/router.js';
import type { SpeechRouter } from '../../ai/speech.js';
import { readCaptureFileKey } from '../../files/capture-files.js';
import type { FileStore } from '../../files/store.js';
import { UNITS } from '../../data/masters.js';
import { CaptureExpense, Extraction } from '../extraction.js';
import { defineAgent, defineStep, type StepContext, type StepResult } from '../runtime.js';
import { checkExtraction, doubtLineAmounts } from './check.js';
import { EXPENSE_JSON_SCHEMA, EXPENSE_PROMPT_VERSION, expenseInstructions, ExpenseReading, expenseOfReading } from './expense.js';
import { EXPENSE_NOTE_JSON_SCHEMA, EXPENSE_NOTE_PROMPT_VERSION, expenseNoteInstructions, ExpenseNoteReading, expenseOfNote } from './expense-note.js';
import { parseBill } from './parser.js';
import { PHOTO_JSON_SCHEMA, PHOTO_PROMPT_VERSION, PhotoReading, photoInstructions, readingOfPhoto } from './photo.js';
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
/** vendors: who the shop has paid before; today in India (YYYY-MM-DD), as a bill is never from a later day (D30). */
export const ExpensePhotoInput = FileInput.extend({ vendors: z.array(z.string()), today: z.string() });

/** The same for a note about an expense (D31). */
export const ExpenseNoteInput = ExpensePhotoInput.omit({ fileKey: true }).extend({ text: z.string().min(1) });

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

export const ReadExpenseOutput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('read'), expense: CaptureExpense, sure: z.boolean() }),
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

/** What a note and a photo are read with: the schema a model's reply must follow, and how it becomes the reading. */
type Reader<T> = { schema: z.ZodType<T>; promptVersion: string; toExtraction: (reply: T) => Extraction };

/** Sends one reading to the AI router. What a reply becomes is up to the step; out of quota, the job waits (D19). */
async function askRouter<T, O>(
  router: AiRouter,
  { schema, promptVersion }: Pick<Reader<T>, 'schema' | 'promptVersion'>,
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

/** Reads a bill and checks the reply against the business's lists. */
const readWithRouter = <T>(
  router: AiRouter,
  input: z.infer<typeof Lists>,
  reader: Reader<T>,
  call: Omit<RouteCall, 'mask' | 'signal'>,
  context: StepContext,
): Promise<ReadResult> => {
  const mask = { customerNames: input.customers.flatMap((c) => c.names), itemNames: input.items.flatMap((i) => i.names) };
  return askRouter(router, reader, { ...call, mask }, context, (reply) => {
    // The owner chose sale or expense; the model does not change it.
    const extraction = doubtLineAmounts({ ...reader.toExtraction(reply), intent: input.intent }, input.items);
    return { kind: 'read' as const, extraction, ...checkExtraction(extraction, input.customers, input.items) };
  });
};

/**
 * The Extractor (D17 to D20). A voice note is turned into text first; our own parser reads the text, and only a bill
 * it is not sure of goes to a model through the AI router. A photo goes to a model that reads images, on a provider
 * that does not use our data; for an expense it copies only the date, vendor, total and GST (D30).
 * A note about an expense goes to a model too (D31). Every reply is checked by a schema; a model never gets tools or
 * phone numbers.
 */
export function createExtractor(deps: { router: AiRouter; speech: SpeechRouter; files: FileStore }) {
  const { router, speech, files } = deps;
  return defineAgent({
    name: 'extractor',
    version: '7',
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
          readWithRouter(
            router,
            input,
            { schema: Extraction, promptVersion: PROMPT_VERSION, toExtraction: (reading) => reading },
            { instructions: extractInstructions(input.intent, context.retryReason), input: input.text, jsonSchema: EXTRACTION_JSON_SCHEMA },
            context,
          ),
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
            { schema: PhotoReading, promptVersion: PHOTO_PROMPT_VERSION, toExtraction: (reply) => readingOfPhoto(reply, input.intent) },
            {
              instructions: photoInstructions(input.intent, context.retryReason),
              jsonSchema: PHOTO_JSON_SCHEMA,
              input: 'Read the bill in this photo.',
              image: { bytes, contentType },
            },
            context,
          );
        },
      }),
      readExpense: defineStep({
        name: 'readExpense',
        captureStep: 'extracting',
        input: ExpensePhotoInput,
        output: ReadExpenseOutput,
        timeoutMs: 60_000,
        retries: 1,
        async run(input, context) {
          const { bytes, contentType } = await loadFile(files, input.fileKey);
          return askRouter(
            router,
            { schema: ExpenseReading, promptVersion: EXPENSE_PROMPT_VERSION },
            {
              instructions: expenseInstructions(context.retryReason),
              jsonSchema: EXPENSE_JSON_SCHEMA,
              input: 'Read the bill in this photo.',
              image: { bytes, contentType },
              mask: { customerNames: [], itemNames: [] },
            },
            context,
            (reply) => ({ kind: 'read' as const, ...expenseOfReading(reply, input.vendors, input.today) }),
          );
        },
      }),
      readExpenseNote: defineStep({
        name: 'readExpenseNote',
        captureStep: 'extracting',
        input: ExpenseNoteInput,
        output: ReadExpenseOutput,
        timeoutMs: 45_000,
        retries: 1,
        run: (input, context) =>
          askRouter(
            router,
            { schema: ExpenseNoteReading, promptVersion: EXPENSE_NOTE_PROMPT_VERSION },
            {
              instructions: expenseNoteInstructions(input.today, context.retryReason),
              jsonSchema: EXPENSE_NOTE_JSON_SCHEMA,
              input: input.text,
              // Vendors the shop has paid are hidden as customers are, where a provider may use our data (D19).
              mask: { customerNames: input.vendors, itemNames: [] },
            },
            context,
            (reply) => ({ kind: 'read' as const, ...expenseOfNote(reply, input.text, input.vendors, input.today) }),
          ),
      }),
    },
  });
}

export type Extractor = ReturnType<typeof createExtractor>;
