import { z } from 'zod';

// Mirrors ReminderSchedule, InvoiceReminderChange and ReminderAction in packages/contract/openapi.yaml (D25).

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
