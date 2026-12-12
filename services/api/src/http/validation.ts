import { z } from 'zod';
import { LANGUAGES } from '../data/accounts.js';
import { checkGstin, GST_TYPES, gstinRequired, STATE_CODES } from '../domain/gst.js';
import { reminderScheduleSchema } from './reminder-validation.js';

// Mirrors BusinessSetup and BusinessUpdate in packages/contract/openapi.yaml.

const language = z.enum(LANGUAGES);
const text = (max: number) => z.string().trim().min(1).max(max);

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
  invoicePrefix: z.string().regex(/^[A-Z0-9]{1,3}$/, 'Invoice prefix is 1 to 3 capital letters or digits'),
  language,
  reminderDefaults: reminderScheduleSchema,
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

export const businessSchema = z.strictObject(businessFields).superRefine(checkGstFields);

export const setupSchema = z
  .strictObject({
    ...businessFields,
    ownerPhone: z.string().regex(/^[6-9][0-9]{9}$/, 'Enter a 10-digit mobile number'),
    appLanguage: language,
    acceptTerms: z.literal(true, 'You must accept the terms and privacy policy'),
  })
  .superRefine(checkGstFields);

export const updateSchema = z
  .strictObject({
    name: businessFields.name,
    address: businessFields.address,
    stateCode: businessFields.stateCode,
    gstType: businessFields.gstType,
    gstin: z.string().trim().toUpperCase().nullable(),
    invoicePrefix: businessFields.invoicePrefix,
    language: businessFields.language,
    reminderDefaults: businessFields.reminderDefaults,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field to change');

/** zod issues → the contract's `details` list. */
export const toDetails = (error: z.ZodError) =>
  error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
