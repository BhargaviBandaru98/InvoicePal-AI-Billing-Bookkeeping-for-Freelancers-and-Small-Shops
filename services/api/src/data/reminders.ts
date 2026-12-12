import mongoose, { Schema, Types } from 'mongoose';
import type { ReminderInput, ReminderRecord, ReminderSchedule } from '../domain/reminders.js';
import type { Language } from './accounts.js';
import type { InvoiceStatus } from './invoices.js';

/** What reminders need to know about a bill. */
export type ReminderBill = Omit<ReminderInput, 'customer'> & {
  id: string;
  number: string | null;
  language: Language | null;
  totalPaise: number;
  paidPaise: number;
  customer: { name: string; whatsapp: string | null; language: Language; remindersOff: boolean } | null;
};

/**
 * Payment reminders (F4, D25): the bill's own schedule and what was sent or skipped; the rest is worked out.
 * Every method takes the business ID first and every query filters by it.
 */
export interface ReminderStore {
  /** Issued and part-paid bills that have a customer, the earliest due date first. */
  unpaidBills(businessId: string): Promise<ReminderBill[]>;
  bill(businessId: string, invoiceId: string): Promise<ReminderBill | null>;
  /** Null gives the bill the shop's schedule again. False if it is not an unpaid bill with a customer. */
  setSchedule(businessId: string, invoiceId: string, own: ReminderSchedule | null): Promise<boolean>;
  /** Keeps the first answer when the reminder is already recorded. */
  record(businessId: string, invoiceId: string, record: ReminderRecord): Promise<void>;
}

type ReminderDoc = ReminderRecord & { businessId: Types.ObjectId; invoiceId: Types.ObjectId };

const reminderSchema = new Schema<ReminderDoc>({
  businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true },
  invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', required: true },
  daysFromDue: { type: Number, required: true },
  status: { type: String, enum: ['sent', 'skipped'], required: true },
  at: { type: Date, required: true },
});
// One answer per reminder, so a repeated tap never counts twice.
reminderSchema.index({ businessId: 1, invoiceId: 1, daysFromDue: 1 }, { unique: true });

export const ReminderModel = mongoose.models['Reminder'] ?? mongoose.model<ReminderDoc>('Reminder', reminderSchema);

/** The bill and customer fields reminders read. */
type BillDoc = {
  _id: Types.ObjectId;
  status: InvoiceStatus;
  number: string | null;
  invoiceDate: string | null;
  dueDate: string;
  language: Language | null;
  customerId: Types.ObjectId | null;
  totals: { totalPaise: number };
  paidPaise?: number;
  reminders?: ReminderSchedule | null;
};
type CustomerDoc = {
  _id: Types.ObjectId;
  name: string;
  whatsapp: string | null;
  language: Language;
  remindersOff?: boolean;
};

const UNPAID: InvoiceStatus[] = ['issued', 'partially_paid'];
const DUPLICATE_KEY = 11000;

export function createMongoReminderStore(): ReminderStore {
  const Reminders = mongoose.model<ReminderDoc>('Reminder');
  const Invoices = mongoose.model('Invoice');
  const Customers = mongoose.model('Customer');

  /** Adds each bill's customer and what was sent or skipped. */
  async function complete(businessId: Types.ObjectId, bills: BillDoc[]): Promise<ReminderBill[]> {
    const [customers, rows] = await Promise.all([
      Customers.find({
        businessId,
        _id: { $in: bills.flatMap((b) => (b.customerId ? [b.customerId] : [])) },
      }).lean<CustomerDoc[]>(),
      Reminders.find({ businessId, invoiceId: { $in: bills.map((b) => b._id) } }).lean(),
    ]);
    const byId = new Map(customers.map((c) => [c._id.toString(), c]));
    return bills.map((b) => {
      const customer = b.customerId ? byId.get(b.customerId.toString()) : undefined;
      return {
        id: b._id.toString(),
        status: b.status,
        number: b.number,
        invoiceDate: b.invoiceDate,
        dueDate: b.dueDate,
        language: b.language,
        totalPaise: b.totals.totalPaise,
        paidPaise: b.paidPaise ?? 0,
        own: b.reminders ? { enabled: b.reminders.enabled, daysFromDue: [...b.reminders.daysFromDue] } : null,
        customer: customer
          ? {
              name: customer.name,
              whatsapp: customer.whatsapp,
              language: customer.language,
              remindersOff: customer.remindersOff ?? false,
            }
          : null,
        records: rows
          .filter((r) => r.invoiceId.equals(b._id))
          .map((r) => ({ daysFromDue: r.daysFromDue, status: r.status, at: r.at })),
      };
    });
  }

  return {
    async unpaidBills(businessId) {
      const bid = new Types.ObjectId(businessId);
      const bills = await Invoices.find({ businessId: bid, status: { $in: UNPAID }, customerId: { $ne: null } })
        .sort({ dueDate: 1, _id: 1 })
        .lean<BillDoc[]>();
      return complete(bid, bills);
    },

    async bill(businessId, invoiceId) {
      const bid = new Types.ObjectId(businessId);
      const bill = await Invoices.findOne({ _id: new Types.ObjectId(invoiceId), businessId: bid }).lean<BillDoc>();
      return bill ? ((await complete(bid, [bill]))[0] ?? null) : null;
    },

    async setSchedule(businessId, invoiceId, own) {
      const result = await Invoices.updateOne(
        {
          _id: new Types.ObjectId(invoiceId),
          businessId: new Types.ObjectId(businessId),
          status: { $in: UNPAID },
          customerId: { $ne: null },
        },
        { $set: { reminders: own } },
      );
      return result.matchedCount > 0;
    },

    async record(businessId, invoiceId, record) {
      try {
        await Reminders.create({
          ...record,
          businessId: new Types.ObjectId(businessId),
          invoiceId: new Types.ObjectId(invoiceId),
        });
      } catch (err) {
        if (typeof err === 'object' && err !== null && 'code' in err && err.code === DUPLICATE_KEY) return;
        throw err;
      }
    },
  };
}
