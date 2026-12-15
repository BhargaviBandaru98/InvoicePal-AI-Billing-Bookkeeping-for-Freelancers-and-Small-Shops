import { z } from 'zod';
import { PAYMENT_MODES } from '../data/ledger.js';
import { EXPENSE_CATEGORIES } from '../domain/expenses.js';
import { amountSchema, indiaDateSchema, optionalText, recordId } from './invoice-validation.js';

const stockLine = z.strictObject({ itemId: recordId, qty: z.number().int().min(1).max(1_000_000_000_000) });

// Mirrors ExpenseFields and the month parameter in packages/contract/openapi.yaml (D27).

/** A name looked up again later, so two spaces typed instead of one do not make a second name. */
const optionalName = (max: number) => optionalText(max).transform((v) => v?.replace(/\s+/g, ' ') ?? null);

export const expenseSchema = z
  .strictObject({
    date: indiaDateSchema,
    vendor: optionalName(100),
    amountPaise: amountSchema,
    gstPaise: z.number().int().min(0),
    category: z.enum(EXPENSE_CATEGORIES),
    ownCategory: optionalName(40),
    mode: z.enum(PAYMENT_MODES),
    note: optionalText(200),
    captureId: recordId.nullable(),
    stockLines: z.array(stockLine).max(50).optional(),
  })
  .refine((e) => e.gstPaise < e.amountPaise, {
    message: 'The GST is included in the amount, so it is less than the amount',
    path: ['gstPaise'],
  })
  .refine((e) => !e.stockLines?.length || e.category === 'stock_purchase', {
    message: 'Only with category stock_purchase',
    path: ['stockLines'],
  })
  .refine((e) => new Set(e.stockLines?.map((l) => l.itemId)).size === (e.stockLines?.length ?? 0), {
    message: 'Each item once',
    path: ['stockLines'],
  })
  .refine((e) => e.ownCategory === null || e.category === 'other', {
    message: 'Only with category other',
    path: ['ownCategory'],
  });

export const monthSchema = z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
export const expenseMonthSchema = z.object({ month: monthSchema.optional() });
