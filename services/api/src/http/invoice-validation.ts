import { z } from 'zod';
import { LANGUAGES } from '../data/accounts.js';
import { INVOICE_STATUSES } from '../data/invoices.js';
import { PAYMENT_MODES } from '../data/ledger.js';
import { UNITS } from '../data/masters.js';
import { MAX_LINES } from '../domain/invoice.js';

// Mirrors InvoiceDraft, InvoiceLineInput, InvoiceCancel and the list parameters in
// packages/contract/openapi.yaml.

export const recordId = z.string().regex(/^[0-9a-f]{24}$/, 'Not a record ID');
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => v || null);

/** YYYY-MM-DD that is a real calendar date. */
export const indiaDateSchema = z
  .string()
  .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/, 'Use YYYY-MM-DD')
  .refine((d) => {
    const parsed = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === d;
  }, 'Not a real date');

const discountSchema = z
  .strictObject({
    kind: z.enum(['amount', 'percent']),
    value: z.number().int().min(0).max(10_000_000_000),
  })
  .refine((d) => d.kind !== 'percent' || d.value <= 10_000, {
    message: 'A percent discount is at most 100%',
    path: ['value'],
  });

export const lineSchema = z.strictObject({
  itemId: recordId.nullable(),
  name: z.string().trim().min(1).max(100),
  hsnSac: z
    .string()
    .regex(/^([0-9]{4}|[0-9]{6}|[0-9]{8})$/, 'HSN/SAC is 4, 6 or 8 digits')
    .nullable(),
  unit: z.enum(UNITS),
  qty: z.number().int().min(1).max(1_000_000_000_000),
  ratePaise: z.number().int().min(0).max(1_000_000_000),
  rateIncludesTax: z.boolean(),
  gstRate: z.number().int().min(0).max(10_000),
  discount: discountSchema.nullable(),
});

export const draftSchema = z.strictObject({
  customerId: recordId.nullable(),
  dueDate: indiaDateSchema,
  notes: optionalText(500),
  lines: z.array(lineSchema).max(MAX_LINES),
});
export type DraftInput = z.infer<typeof draftSchema>;

export const cancelSchema = z.strictObject({ reason: optionalText(200) });

/** null: the bill's own language. */
export const shareSchema = z.strictObject({ language: z.enum(LANGUAGES).nullable() });

export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{16,64}$/, 'Send an Idempotency-Key of 16 to 64 letters, digits, - or _');

/** Query strings arrive as text; unknown parameters are ignored. */
export const invoiceListSchema = z.object({
  status: z.enum(INVOICE_STATUSES).optional(),
  q: z
    .string()
    .trim()
    .max(60)
    .optional()
    .transform((v) => v || undefined),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

// Mirrors PaymentCreate, UdhaarCreate and LedgerVoid (D15).
export const amountSchema = z.number().int().min(1).max(100_000_000_000);

export const paymentSchema = z
  .strictObject({
    customerId: recordId.nullable(),
    invoiceId: recordId.nullable(),
    kind: z.enum(['payment', 'adjustment']),
    amountPaise: amountSchema,
    date: indiaDateSchema,
    mode: z.enum(PAYMENT_MODES).nullable(),
    note: optionalText(200),
  })
  .refine((p) => (p.customerId === null) !== (p.invoiceId === null), {
    message: 'Give a customer or a bill, not both',
    path: ['invoiceId'],
  })
  .refine((p) => (p.kind === 'payment') === (p.mode !== null), {
    message: 'A payment needs a mode; an adjustment has none',
    path: ['mode'],
  });

export const udhaarSchema = z.strictObject({
  amountPaise: amountSchema,
  date: indiaDateSchema,
  note: z.string().trim().min(1).max(200),
});

export const voidSchema = z.strictObject({ reason: z.string().trim().min(1).max(200) });
