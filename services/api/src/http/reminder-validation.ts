import { z } from 'zod';
import { LANGUAGES } from '../data/accounts.js';

// Mirrors ReminderSchedule, InvoiceReminderChange, ReminderAction and Device in packages/contract/openapi.yaml
// (D25, D26).

const day = z.number().int().min(-30).max(60);

export const reminderScheduleSchema = z.strictObject({
  enabled: z.boolean(),
  daysFromDue: z
    .array(day)
    .min(1)
    .max(10)
    .refine((days) => new Set(days).size === days.length, 'Give each day once')
    .transform((days) => days.toSorted((a, b) => a - b)),
});

export const reminderChangeSchema = z.strictObject({ own: reminderScheduleSchema.nullable() });

export const reminderActionSchema = z.strictObject({ daysFromDue: day, status: z.enum(['sent', 'skipped']) });

export const deviceSchema = z.strictObject({
  installationId: z.string().regex(/^[A-Za-z0-9_-]{10,200}$/),
  language: z.enum(LANGUAGES),
});
