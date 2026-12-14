import { z } from 'zod';
import { PAYMENT_MODES } from '../data/ledger.js';
import { EXPENSE_CATEGORIES } from '../domain/expenses.js';

/**
 * What the Extractor returns, from our own parser or from a model (requirements, section 7). Amounts are rupees as
 * said; code turns them into paise later. Units are as said by a model, or a D12 unit code from our parser.
 */
export const Extraction = z.object({
  intent: z.enum(['sale', 'expense']),
  language: z.enum(['en', 'hi', 'te', 'mixed']),
  party: z.object({
    name: z.string().nullable(), // customer for a sale, vendor for an expense
    confidence: z.number().min(0).max(1),
  }),
  items: z.array(
    z.object({
      name: z.string(),
      quantity: z.number().positive(),
      unit: z.string().nullable(),
      rate: z.number().nonnegative().nullable(),
      discount: z.number().nonnegative().nullable(),
      confidence: z.number().min(0).max(1),
    }),
  ),
  statedTotal: z.number().nullable(), // only if the owner said or wrote one
  notes: z.string().nullable(),
});
export type Extraction = z.infer<typeof Extraction>;
export type ExtractionItem = Extraction['items'][number];

/** What was read from the photo of a purchase bill (D30), or from a note about an expense (D31); the contract's CaptureExpense. Null: not read. */
export const CaptureExpense = z.object({
  date: z.string().nullable(),
  vendor: z.string().nullable(),
  amountPaise: z.number().int().positive().nullable(),
  gstPaise: z.number().int().nonnegative(),
  category: z.enum(EXPENSE_CATEGORIES).nullable(),
  /** How it was paid, when a note says so; not read from a photo. Captures saved before D31 have no such field. */
  mode: z.enum(PAYMENT_MODES).nullable().default(null),
});
export type CaptureExpense = z.infer<typeof CaptureExpense>;

/** Below this a field is highlighted for the owner (FR-1.4, D17). */
export const LOW_CONFIDENCE = 0.75;
