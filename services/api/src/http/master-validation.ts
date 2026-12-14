import { z } from 'zod';
import { LANGUAGES } from '../data/accounts.js';
import { STOCK_ACTIONS, UNITS } from '../data/masters.js';
import { checkGstin, STATE_CODES } from '../domain/gst.js';
import { addressSchema } from './validation.js';

// Mirrors CustomerCreate, CustomerUpdate, ItemCreate, ItemUpdate and the list parameters in
// packages/contract/openapi.yaml.

const text = (max: number) => z.string().trim().min(1).max(max);
const whatsapp = z.string().regex(/^[6-9][0-9]{9}$/, 'Enter a 10-digit mobile number');
const gstin = z.string().trim().toUpperCase();
const hsnSac = z.string().regex(/^([0-9]{4}|[0-9]{6}|[0-9]{8})$/, 'HSN/SAC is 4, 6 or 8 digits');
const paise = z.number().int().min(0).max(1_000_000_000);
const quantity = z.number().int().min(0).max(1_000_000_000_000);
const gstRate = z.number().int().min(0).max(10_000);
const aliases = z
  .array(text(60))
  .max(10)
  // Drops repeats that differ only in case, keeping the first spelling.
  .transform((list) => list.filter((a, i) => list.findIndex((b) => b.toLowerCase() === a.toLowerCase()) === i));

/** A customer's GSTIN is optional, but when given it must be valid and belong to the customer's state. */
function checkCustomerGstin(value: { gstin: string | null; stateCode: string }, ctx: z.RefinementCtx): void {
  if (value.gstin === null) return;
  const problem = checkGstin(value.gstin, value.stateCode);
  if (problem === 'format') ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'GSTIN format is not valid' });
  if (problem === 'checksum') ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'GSTIN check digit is wrong' });
  if (problem === 'state_mismatch') {
    ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'GSTIN does not belong to the chosen state' });
  }
}

export const customerCreateSchema = z
  .strictObject({
    name: text(100),
    whatsapp: whatsapp.optional(),
    gstin: gstin.optional(),
    stateCode: z.enum(STATE_CODES),
    address: addressSchema.optional(),
    language: z.enum(LANGUAGES).optional(),
    remindersOff: z.boolean().default(false),
  })
  .transform((v) => ({
    name: v.name,
    whatsapp: v.whatsapp ?? null,
    gstin: v.gstin || null,
    stateCode: v.stateCode,
    address: v.address ?? null,
    language: v.language,
    remindersOff: v.remindersOff,
  }))
  .superRefine(checkCustomerGstin);

export const customerUpdateSchema = z
  .strictObject({
    name: text(100),
    whatsapp: whatsapp.nullable(),
    gstin: gstin.nullable().transform((v) => v || null),
    stateCode: z.enum(STATE_CODES),
    address: addressSchema.nullable(),
    language: z.enum(LANGUAGES),
    remindersOff: z.boolean(),
    archived: z.boolean(),
  })
  .superRefine(checkCustomerGstin);

export const itemCreateSchema = z.strictObject({
  name: text(100),
  aliases: aliases.default([]),
  hsnSac: hsnSac.nullable().default(null),
  unit: z.enum(UNITS),
  ratePaise: paise,
  rateIncludesTax: z.boolean(),
  gstRate,
  trackStock: z.boolean().default(false),
  stockQty: quantity.default(0),
  lowStockAt: quantity.nullable().default(null),
});

export const itemUpdateSchema = z.strictObject({
  name: text(100),
  aliases,
  hsnSac: hsnSac.nullable(),
  unit: z.enum(UNITS),
  ratePaise: paise,
  rateIncludesTax: z.boolean(),
  gstRate,
  trackStock: z.boolean(),
  lowStockAt: quantity.nullable(),
  archived: z.boolean(),
});

/** Adding or taking away nothing is a mistake; nothing left on the shelf is a count. */
export const stockAdjustSchema = z
  .strictObject({ action: z.enum(STOCK_ACTIONS), qty: quantity })
  .refine((v) => v.action === 'count' || v.qty > 0, { path: ['qty'], message: 'Enter a quantity above zero' });

/** Query strings arrive as text; unknown parameters are ignored. */
export const listQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .max(60)
    .optional()
    .transform((v) => v || undefined),
  includeArchived: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const itemListQuerySchema = listQuerySchema.extend({
  lowStock: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});
