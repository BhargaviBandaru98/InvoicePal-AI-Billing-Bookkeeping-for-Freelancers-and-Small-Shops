import { z } from 'zod';
import type { AiRouter } from '../../ai/router.js';
import type { AccountStore } from '../../data/accounts.js';
import { FLAG_CODES, type CaptureFlag } from '../../data/captures.js';
import type { InvoiceStore } from '../../data/invoices.js';
import type { ItemRecord, MasterStore } from '../../data/masters.js';
import { buildDraft, type DraftInput } from '../../domain/draft.js';
import { addDays, DEFAULT_DUE_DAYS, indiaDate } from '../../domain/invoice.js';
import { Extraction } from '../extraction.js';
import { defineAgent, defineStep } from '../runtime.js';
import { leftovers, Matching, matchReading, planDraft, totalFlag } from './draft.js';
import { LOW_MATCH } from './match.js';
import { AI_MATCH_JSON_SCHEMA, AiMatch, MATCH_PROMPT_VERSION, matchInput, matchInstructions, MAX_LIST_NAMES } from './prompt.js';

const Candidates = z.array(z.object({ id: z.string(), names: z.array(z.string()).min(1) }));

export const MatchInput = z.object({ extraction: Extraction, customers: Candidates, items: Candidates });
export const MatchWithAiInput = MatchInput.extend({ matching: Matching });
export const MatchWithAiOutput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('matched'), matching: Matching }),
  // Every provider that may see names is busy: the draft is made without, never waiting (D21).
  z.object({ kind: z.literal('busy') }),
]);

export const DraftStepInput = z.object({ businessId: z.string(), captureId: z.string(), extraction: Extraction, matching: Matching });
const Flag = z.object({ code: z.enum(FLAG_CODES), line: z.number().int().min(0).nullable(), said: z.string().nullable() });
export const DraftStepOutput = z.object({ invoiceId: z.string(), flags: z.array(Flag) });

export type LedgerDeps = {
  router: AiRouter;
  accounts: Pick<AccountStore, 'getBusiness'>;
  masters: Pick<MasterStore, 'getCustomer' | 'getItem'>;
  invoices: Pick<InvoiceStore, 'createDraft'>;
  clock?: () => number;
};

/** One line per list entry: its name, then its other names, so a model sees "Sona Masoori Rice (chawal, rice)". */
const listLine = (names: string[]) => (names.length > 1 ? `${names[0]} (${names.slice(1).join(', ')})` : names[0]!);

/**
 * The Ledger agent (D21): matches a sale's reading to the business's customers and items, by code first and by a
 * model only for names code could not match, then makes the draft invoice with HSN, GST rate and the GST split
 * worked out in code (domain/invoice.ts), and lists what the owner must check before issuing it.
 */
export function createLedger(deps: LedgerDeps) {
  const clock = deps.clock ?? Date.now;
  return defineAgent({
    name: 'ledger',
    version: '2',
    steps: {
      match: defineStep({
        name: 'match',
        captureStep: 'matching',
        input: MatchInput,
        output: Matching,
        timeoutMs: 10_000,
        retries: 0,
        async run(input) {
          const output = matchReading(input.extraction, input.customers, input.items);
          return { output, model: null, promptVersion: null, tokens: null, costPaise: 0 };
        },
      }),
      matchWithAi: defineStep({
        name: 'matchWithAi',
        captureStep: 'matching',
        input: MatchWithAiInput,
        output: MatchWithAiOutput,
        timeoutMs: 30_000,
        retries: 1,
        async run(input, context) {
          const names = leftovers(input.extraction, input.matching);
          const customers = input.customers.slice(0, MAX_LIST_NAMES);
          const items = input.items.slice(0, MAX_LIST_NAMES);
          const result = await deps.router.route(
            AiMatch,
            {
              instructions: matchInstructions(context.retryReason),
              input: matchInput(names, { customers: customers.map((c) => listLine(c.names)), items: items.map((i) => listLine(i.names)) }),
              jsonSchema: AI_MATCH_JSON_SCHEMA,
              // Names are what is asked about, so they cannot be masked: only providers that do not use our data.
              mask: { customerNames: [], itemNames: [] },
              privateOnly: true,
              signal: context.signal,
            },
            (failed) => context.recordCall({ model: `${failed.provider}:${failed.model}`, durationMs: failed.durationMs, error: failed.error }),
          );
          if (result.kind === 'failed') throw new Error(result.error);
          if (result.kind === 'busy') return { output: { kind: 'busy' as const }, model: null, promptVersion: MATCH_PROMPT_VERSION, tokens: null, costPaise: 0 };

          // Only names that were asked about, and only numbers that are on the lists; anything else is a bad reply.
          const reply = result.output;
          const asked = new Set(names.items.map((i) => i.line));
          if (reply.customer !== null && (names.customer === null || reply.customer > customers.length)) {
            throw new Error('reply not valid: customer');
          }
          if (reply.items.some((i) => !asked.has(i.line) || (i.item !== null && i.item > items.length))) {
            throw new Error('reply not valid: items');
          }
          // A model's match is never sure: it is highlighted for the owner to confirm.
          const byAi = (id: string) => ({ id, score: LOW_MATCH, how: 'ai' as const });
          const matching: Matching = {
            customer: input.matching.customer ?? (reply.customer !== null ? byAi(customers[reply.customer - 1]!.id) : null),
            items: input.matching.items.map((m, line) => {
              const found = reply.items.find((i) => i.line === line);
              return m ?? (found && found.item !== null ? byAi(items[found.item - 1]!.id) : null);
            }),
          };
          return {
            output: { kind: 'matched' as const, matching },
            model: `${result.provider}:${result.model}`,
            promptVersion: MATCH_PROMPT_VERSION,
            tokens: result.tokens,
            costPaise: 0,
          };
        },
      }),
      draft: defineStep({
        name: 'draft',
        captureStep: 'checking_gst',
        input: DraftStepInput,
        output: DraftStepOutput,
        timeoutMs: 30_000,
        retries: 1,
        async run({ businessId, captureId, extraction, matching }) {
          const business = await deps.accounts.getBusiness(businessId);
          if (!business) throw new Error('business not found');
          const found = matching.customer ? await deps.masters.getCustomer(businessId, matching.customer.id) : null;
          const customer = found && !found.archived ? found : null;
          const ids = [...new Set(matching.items.flatMap((m) => (m ? [m.id] : [])))];
          const records = await Promise.all(ids.map((id) => deps.masters.getItem(businessId, id)));
          const items = new Map<string, ItemRecord>(records.flatMap((r) => (r && !r.archived ? [[r.id, r] as const] : [])));

          const dueDate = addDays(indiaDate(new Date(clock())), DEFAULT_DUE_DAYS);
          const plan = planDraft(extraction, matching, { customer, items }, dueDate);
          const flags: CaptureFlag[] = [...plan.flags];
          let input: DraftInput = plan.input;
          let fields = buildDraft(business, input, customer);
          if (Array.isArray(fields)) {
            // A discount said larger than its line is dropped and flagged; anything else is a step failure.
            const dropped = new Set(fields.flatMap((p) => (p.path.endsWith('.discount') ? [Number(p.path.split('.')[1])] : [])));
            input = { ...input, lines: input.lines.map((l, i) => (dropped.has(i) ? { ...l, discount: null } : l)) };
            for (const line of dropped) flags.push({ code: 'discount_dropped', line, said: null });
            fields = buildDraft(business, input, customer);
            if (Array.isArray(fields)) throw new Error(`draft not valid: ${fields.map((p) => p.path).join(', ')}`);
          }
          flags.push(...totalFlag(extraction, fields.totals.totalPaise));
          // The capture's own ID as the key: a job that runs again finds the same draft.
          const { invoice } = await deps.invoices.createDraft(businessId, `capture-${captureId}`, fields, captureId);
          return { output: { invoiceId: invoice.id, flags }, model: null, promptVersion: null, tokens: null, costPaise: 0 };
        },
      }),
    },
  });
}

export type Ledger = ReturnType<typeof createLedger>;
