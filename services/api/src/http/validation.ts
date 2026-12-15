import { z } from 'zod';
import {
  BILL_COLORS,
  BILL_FONTS,
  BILL_LAYOUTS,
  KEEP_BILLS,
  KEEP_YEARS,
  LANGUAGES,
  PLAIN_STYLE,
} from '../data/accounts.js';
import { checkGstin, GST_TYPES, gstinRequired, STATE_CODES } from '../domain/gst.js';
import { reminderScheduleSchema } from './reminder-validation.js';

// Mirrors BusinessSetup and BusinessUpdate in packages/contract/openapi.yaml.

const language = z.enum(LANGUAGES);
const text = (max: number) => z.string().trim().min(1).max(max);
const mobile = z.string().regex(/^[6-9][0-9]{9}$/, 'Enter a 10-digit mobile number');

export const addressSchema = z.strictObject({
  line1: text(120),
  line2: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v ? v : undefined)),
  city: text(60),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, 'PIN code must be 6 digits'),
});

// Up to 28, so that every month has the day.
const monthStartDay = z.number().int().min(1).max(28);

const billStyle = z.strictObject({
  layout: z.enum(BILL_LAYOUTS),
  color: z.enum(BILL_COLORS),
  font: z.enum(BILL_FONTS),
  heading: z
    .string()
    .trim()
    .max(80)
    .nullable()
    .transform((v) => v || null),
});

const businessFields = {
  name: text(100),
  address: addressSchema,
  stateCode: z.enum(STATE_CODES),
  gstType: z.enum(GST_TYPES),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .nullable()
    .optional()
    .transform((v) => v || null),
  billPhone: mobile
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  billLine: z
    .string()
    .trim()
    .max(100)
    .nullable()
    .optional()
    .transform((v) => v || null),
  invoicePrefix: z.string().regex(/^[A-Z0-9]{1,3}$/, 'Invoice prefix is 1 to 3 capital letters or digits'),
  language,
  reminderDefaults: reminderScheduleSchema,
  monthStartDay: monthStartDay.default(1),
  keepBills: z.enum(KEEP_BILLS).default('eight_years'),
  keepBillsYears: z
    .number()
    .int()
    .min(KEEP_YEARS.min)
    .max(KEEP_YEARS.max)
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  billStyle: billStyle.default(PLAIN_STYLE),
};

type GstFields = { gstType: (typeof GST_TYPES)[number]; gstin: string | null; stateCode: string };

/** GST type, GSTIN and state must agree: registered businesses need a valid GSTIN from their own state. */
export function checkGstFields(value: GstFields, ctx: z.RefinementCtx): void {
  if (!gstinRequired(value.gstType)) {
    if (value.gstin !== null) {
      ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'Unregistered businesses have no GSTIN' });
    }
    return;
  }
  if (value.gstin === null) {
    ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'GSTIN is required for registered businesses' });
    return;
  }
  const problem = checkGstin(value.gstin, value.stateCode);
  if (problem === 'format') ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'GSTIN format is not valid' });
  if (problem === 'checksum') ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'GSTIN check digit is wrong' });
  if (problem === 'state_mismatch') {
    ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'GSTIN does not belong to the chosen state' });
  }
}

/** The owner's own years come with keepBills always (D36). */
function checkKeepBills(value: { keepBills: string; keepBillsYears: number | null }, ctx: z.RefinementCtx): void {
  if (value.keepBillsYears !== null && value.keepBills !== 'always') {
    ctx.addIssue({ code: 'custom', path: ['keepBillsYears'], message: 'Only with keepBills always' });
  }
}

export const setupSchema = z
  .strictObject({
    ...businessFields,
    ownerPhone: mobile,
    appLanguage: language,
    acceptTerms: z.literal(true, 'You must accept the terms and privacy policy'),
  })
  .superRefine(checkGstFields)
  .superRefine(checkKeepBills);

export const accountDeletionSchema = z.strictObject({ confirm: z.literal(true) });

/** The whole record (D12, D28): what an owner leaves empty arrives as null, never as a missing field. */
export const updateSchema = z
  .strictObject({
    ...businessFields,
    gstin: z.string().trim().toUpperCase().nullable(),
    billPhone: mobile.nullable(),
    billLine: z
      .string()
      .trim()
      .max(100)
      .nullable()
      .transform((v) => v || null),
    monthStartDay,
    keepBills: z.enum(KEEP_BILLS),
    billStyle: billStyle.optional(),
  })
  .superRefine(checkGstFields)
  .superRefine(checkKeepBills);

/** zod issues → the contract's `details` list. */
export const toDetails = (error: z.ZodError) =>
  error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
