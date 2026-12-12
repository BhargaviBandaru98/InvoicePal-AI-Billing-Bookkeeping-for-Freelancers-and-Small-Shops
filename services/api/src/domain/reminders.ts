import { addDays } from './invoice.js';

/** Days are counted from the due date: -1 is the day before, 0 the due date, 3 three days after (D25). */
export type ReminderSchedule = { enabled: boolean; daysFromDue: number[] };

/** FR-4.1: 1 day before, on the due date, 3 and 7 days after. */
export const DEFAULT_REMINDER_DAYS: readonly number[] = [-1, 0, 3, 7];

export type BillStatus = 'draft' | 'issued' | 'partially_paid' | 'paid' | 'cancelled';
export type ReminderOff = 'draft' | 'cancelled' | 'paid' | 'no_customer' | 'customer_off' | 'bill_off' | 'shop_off';

/** What the owner did with one of a bill's reminders. */
export type ReminderRecord = { daysFromDue: number; status: 'sent' | 'skipped'; at: Date };
export type Reminder = {
  daysFromDue: number;
  date: string;
  status: 'scheduled' | 'due' | 'sent' | 'skipped' | 'missed';
  recordedAt: Date | null;
};

export type ReminderInput = {
  status: BillStatus;
  invoiceDate: string | null;
  dueDate: string;
  /** Null for a walk-in bill. */
  customer: { remindersOff: boolean } | null;
  /** The bill's own schedule; null to use the shop's. */
  own: ReminderSchedule | null;
  records: readonly ReminderRecord[];
};
export type ReminderPlan = { offReason: ReminderOff | null; reminders: Reminder[] };

/** Why a bill has no reminders to come. The customer's wish wins over the bill, and the bill over the shop. */
function offReason(bill: ReminderInput, shop: ReminderSchedule): ReminderOff | null {
  if (bill.status === 'draft' || bill.status === 'cancelled' || bill.status === 'paid') return bill.status;
  if (!bill.customer) return 'no_customer';
  if (bill.customer.remindersOff) return 'customer_off';
  if (bill.own) return bill.own.enabled ? null : 'bill_off';
  return shop.enabled ? null : 'shop_off';
}

/**
 * The bill's reminders on `today`, earliest first. At most one is due: the latest whose day has come, if no
 * later one was sent or skipped. Days on or before the bill's own date are left out (D25).
 */
export function planReminders(bill: ReminderInput, shop: ReminderSchedule, today: string): ReminderPlan {
  const off = offReason(bill, shop);
  const records = new Map(bill.records.map((r) => [r.daysFromDue, r]));
  const planned = (off ? [] : (bill.own ?? shop).daysFromDue).filter(
    (day) => addDays(bill.dueDate, day) > (bill.invoiceDate ?? ''),
  );
  const days = [...new Set([...planned, ...records.keys()])].sort((a, b) => a - b);
  const latest = days.filter((day) => addDays(bill.dueDate, day) <= today).at(-1);
  const reminders = days.map((daysFromDue): Reminder => {
    const date = addDays(bill.dueDate, daysFromDue);
    const record = records.get(daysFromDue);
    if (record) return { daysFromDue, date, status: record.status, recordedAt: record.at };
    const status = date > today ? 'scheduled' : daysFromDue === latest ? 'due' : 'missed';
    return { daysFromDue, date, status, recordedAt: null };
  });
  return { offReason: off, reminders };
}

/** The one reminder the owner can send on `today`, if any. */
export const dueReminder = (bill: ReminderInput, shop: ReminderSchedule, today: string): Reminder | undefined =>
  planReminders(bill, shop, today).reminders.find((r) => r.status === 'due');

const INDIA_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const FIRST_HOUR = 9;
const LAST_HOUR = 20;

/** FR-4.3: reminders go out from 9 am until 8 pm in India. */
export function isReminderTime(now: Date): boolean {
  const hour = new Date(now.getTime() + INDIA_OFFSET_MS).getUTCHours();
  return hour >= FIRST_HOUR && hour < LAST_HOUR;
}
