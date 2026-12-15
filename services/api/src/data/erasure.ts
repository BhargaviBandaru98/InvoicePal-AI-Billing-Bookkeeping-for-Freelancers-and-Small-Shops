import mongoose, { Types } from 'mongoose';
import type { KeepBills } from './accounts.js';
import { applyAgain } from './ledger.js';
import type { InvoiceStatus } from './invoices.js';
// The collections below, read by name.
import './accounts.js';
import './agent-runs.js';
import './captures.js';
import './devices.js';
import './expenses.js';
import './invoices.js';
import './masters.js';
import './reminders.js';
import './reports.js';
import './stock-movements.js';

/** Every collection whose records belong to a business. An integration test fails when one is missing here. */
const RECORDS = [
  'AgentRun',
  'Capture',
  'Device',
  'Reminder',
  'MonthlySummary',
  'StockMovement',
  'LedgerEntry',
  'Expense',
  'Invoice',
  'Counter',
  'Item',
  'Customer',
];

export type AccountDue = { userId: string; uid: string; businessId: string | null };
export type OldBill = { businessId: string; invoiceId: string; captureFileKey: string | null };

/**
 * Deleting for good (D36): accounts the owner asked to delete, and bills past the years the shop keeps them. Only the
 * nightly job uses it, for every business: the third exception to "every query adds businessId" (after D23 and D26).
 * Each delete of a shop's records still names that one business.
 */
export interface ErasureStore {
  /** Accounts whose day has come. */
  accountsDue(today: string): Promise<AccountDue[]>;
  /** Everything the business recorded; the business itself stays, so a failed run can find it again. */
  eraseRecords(businessId: string): Promise<void>;
  eraseBusiness(businessId: string): Promise<void>;
  eraseUser(userId: string): Promise<void>;
  /** Paid and cancelled bills dated before the years the shop keeps them. */
  oldBills(today: string): Promise<OldBill[]>;
  /** The bill with its payments, reminders, stock history and capture. What the customer owes stays the same. */
  eraseBill(businessId: string, invoiceId: string): Promise<void>;
}

const YEARS: Record<Exclude<KeepBills, 'always'>, number> = { eight_years: 8, ten_years: 10 };
const yearsBefore = (date: string, years: number) => `${Number(date.slice(0, 4)) - years}${date.slice(4)}`;

/** The invoice fields read here. */
type BillDoc = {
  _id: Types.ObjectId;
  status: InvoiceStatus;
  number: string | null;
  invoiceDate: string;
  issuedAt: Date | null;
  customerId: Types.ObjectId | null;
  captureId: Types.ObjectId | null;
  totals: { totalPaise: number };
};
const FINISHED: InvoiceStatus[] = ['paid', 'cancelled'];

export function createMongoErasureStore(): ErasureStore {
  const Users = mongoose.model('User');
  const Businesses = mongoose.model('Business');
  const Captures = mongoose.model('Capture');
  const AgentRuns = mongoose.model('AgentRun');
  const Reminders = mongoose.model('Reminder');
  const StockMovements = mongoose.model('StockMovement');
  const Entries = mongoose.model('LedgerEntry');
  const Invoices = mongoose.model('Invoice');
  return {
    async accountsDue(today) {
      const users = await Users.find(
        { deletionDate: { $type: 'string', $lte: today } },
        { firebaseUid: 1 },
      ).lean<{ _id: Types.ObjectId; firebaseUid: string }[]>();
      return Promise.all(
        users.map(async ({ _id, firebaseUid }) => {
          const business = await Businesses.findOne({ ownerId: _id }, { _id: 1 }).lean<{ _id: Types.ObjectId }>();
          return { userId: _id.toString(), uid: firebaseUid, businessId: business ? business._id.toString() : null };
        }),
      );
    },

    async eraseRecords(businessId) {
      for (const name of RECORDS) await mongoose.model(name).deleteMany({ businessId: new Types.ObjectId(businessId) });
    },

    async eraseBusiness(businessId) {
      await Businesses.deleteOne({ _id: new Types.ObjectId(businessId) });
    },

    async eraseUser(userId) {
      await Users.deleteOne({ _id: new Types.ObjectId(userId) });
    },

    async oldBills(today) {
      const shops = await Businesses.find(
        { $or: [{ keepBills: { $ne: 'always' } }, { keepBillsYears: { $type: 'number' } }] },
        { keepBills: 1, keepBillsYears: 1 },
      ).lean<{ _id: Types.ObjectId; keepBills?: KeepBills; keepBillsYears?: number | null }[]>();
      const found: OldBill[] = [];
      for (const shop of shops) {
        // Shops set up before D36 have no choice saved.
        const choice = shop.keepBills ?? 'eight_years';
        const years = shop.keepBillsYears ?? (choice === 'always' ? null : YEARS[choice]);
        if (years === null) continue;
        const before = yearsBefore(today, years);
        const bills = await Invoices.find(
          { businessId: shop._id, status: { $in: FINISHED }, invoiceDate: { $type: 'string', $lt: before } },
          { captureId: 1 },
        ).lean<Pick<BillDoc, '_id' | 'captureId'>[]>();
        for (const bill of bills) {
          const capture = bill.captureId
            ? await Captures.findOne({ _id: bill.captureId, businessId: shop._id }, { fileKey: 1 }).lean<{
                fileKey: string | null;
              }>()
            : null;
          found.push({
            businessId: shop._id.toString(),
            invoiceId: bill._id.toString(),
            captureFileKey: capture?.fileKey ?? null,
          });
        }
      }
      return found;
    },

    async eraseBill(businessId, invoiceId) {
      const bid = new Types.ObjectId(businessId);
      const _id = new Types.ObjectId(invoiceId);
      const bill = await Invoices.findOne({ _id, businessId: bid, status: { $in: FINISHED } }).lean<BillDoc>();
      if (!bill) return;
      // The bill goes last, so a run that stops half way finds it again.
      await Reminders.deleteMany({ businessId: bid, invoiceId: _id });
      await StockMovements.deleteMany({ businessId: bid, refId: _id });
      if (bill.captureId) {
        await AgentRuns.deleteMany({ businessId: bid, captureId: bill.captureId });
        await Captures.deleteOne({ _id: bill.captureId, businessId: bid });
      }
      await mongoose.connection.transaction(async (session) => {
        const own = { businessId: bid, invoiceId: _id };
        const credits = await Entries.find({ ...own, voidedAt: null }, { amountPaise: 1 }, { session }).lean<
          { amountPaise: number }[]
        >();
        await Entries.deleteMany(own, { session });
        await Invoices.deleteOne({ _id, businessId: bid }, { session });
        if (!bill.customerId) return;
        // Money the customer paid without naming this bill stays in the ledger, so the amount it paid for stays too, as
        // a plain entry. Without it that money would count towards other bills.
        const rest = bill.totals.totalPaise - credits.reduce((sum, c) => sum + c.amountPaise, 0);
        if (bill.status === 'paid' && rest > 0) {
          await Entries.create(
            [
              {
                businessId: bid,
                customerId: bill.customerId,
                kind: 'udhaar',
                date: bill.invoiceDate,
                amountPaise: rest,
                note: bill.number,
                idempotencyKey: `erased-bill-${invoiceId}`,
                createdAt: bill.issuedAt ?? new Date(0),
              },
            ],
            { session },
          );
        }
        await applyAgain(session, businessId, { customerId: bill.customerId.toString() });
      });
    },
  };
}
