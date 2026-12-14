import mongoose, { Schema, Types, type ClientSession } from 'mongoose';
import { applyLedger, billStatus, type Applied, type Credit, type Debt } from '../domain/ledger.js';

// Types only from invoices.ts: it imports this file, and its models are looked up by name at call time.
import type { InvoiceStatus, PdfKeys } from './invoices.js';

export const PAYMENT_MODES = ['cash', 'upi', 'bank', 'other'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

/** Stored entries; bills are invoices and join the ledger when it is read (decision D15). */
export const ENTRY_KINDS = ['udhaar', 'payment', 'adjustment'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];
export type LedgerKind = 'bill' | EntryKind;

export type LedgerEntryRecord = {
  /** The entry's ID; for a bill, the invoice ID. */
  id: string;
  kind: LedgerKind;
  date: string;
  amountPaise: number;
  /** For a bill or udhaar entry, how much of it is paid; 0 for the others. */
  paidPaise: number;
  mode: PaymentMode | null;
  note: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  customerId: string | null;
  /** A voided entry or a cancelled bill. */
  voided: boolean;
  voidReason: string | null;
  createdAt: Date;
};

export type LedgerView = {
  customerId: string;
  balancePaise: number;
  advancePaise: number;
  oldestUnpaidDate: string | null;
  /** Newest first. */
  entries: LedgerEntryRecord[];
};

/** Exactly one of customerId and invoiceId is set. */
export type PaymentInput = {
  customerId: string | null;
  invoiceId: string | null;
  kind: 'payment' | 'adjustment';
  amountPaise: number;
  date: string;
  mode: PaymentMode | null;
  note: string | null;
};
export type UdhaarInput = { amountPaise: number; date: string; note: string };

export type Dashboard = {
  todaySalesPaise: number;
  todayBillCount: number;
  receivablePaise: number;
  overduePaise: number;
  overdueBillCount: number;
};

export type Saved = { entry: LedgerEntryRecord; created: boolean };
/** not_found: no such customer or bill; wrong_state: a draft or cancelled bill; too_much: more than is left on it. */
export type RecordError = { error: 'not_found' | 'wrong_state' | 'too_much' };
export type VoidError = { error: 'not_found' | 'already_voided' };

/**
 * Payments, adjustments and udhaar entries. Every method takes the business ID first and every query
 * filters by it. Every change applies the whole ledger again in the same transaction (D15).
 */
export interface LedgerStore {
  /** A second call with the same key returns the first entry, with created false. */
  record(businessId: string, idempotencyKey: string, input: PaymentInput): Promise<Saved | RecordError>;
  addUdhaar(
    businessId: string,
    customerId: string,
    idempotencyKey: string,
    input: UdhaarInput,
  ): Promise<Saved | RecordError>;
  void(businessId: string, id: string, reason: string, now: Date): Promise<LedgerEntryRecord | VoidError>;
  /** Null if there is no such customer. */
  ledger(businessId: string, customerId: string): Promise<LedgerView | null>;
  /** Payments and adjustments recorded against the bill, newest first; null if there is no such bill. */
  invoiceEntries(businessId: string, invoiceId: string): Promise<LedgerEntryRecord[] | null>;
  dashboard(businessId: string, today: string): Promise<Dashboard>;
  /** Every stored entry, oldest first, for the shop's copy of its data (D36); bills are not among them. */
  entries(businessId: string): Promise<LedgerEntryRecord[]>;
}

type EntryDoc = {
  businessId: Types.ObjectId;
  customerId: Types.ObjectId | null;
  invoiceId: Types.ObjectId | null;
  invoiceNumber: string | null;
  kind: EntryKind;
  date: string;
  amountPaise: number;
  paidPaise: number;
  mode: PaymentMode | null;
  note: string | null;
  idempotencyKey: string;
  voidedAt: Date | null;
  voidReason: string | null;
  createdAt: Date;
};

const entrySchema = new Schema<EntryDoc>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', default: null },
    invoiceNumber: { type: String, default: null },
    kind: { type: String, enum: ENTRY_KINDS, required: true },
    date: { type: String, required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    paidPaise: { type: Number, required: true, default: 0 },
    mode: { type: String, enum: PAYMENT_MODES, default: null },
    note: { type: String, default: null },
    idempotencyKey: { type: String, required: true },
    voidedAt: { type: Date, default: null },
    voidReason: { type: String, default: null },
  },
  { timestamps: true },
);
entrySchema.index({ businessId: 1, customerId: 1, date: -1 });
entrySchema.index({ businessId: 1, invoiceId: 1 });
// A retried request finds the first entry instead of recording the money twice.
entrySchema.index({ businessId: 1, idempotencyKey: 1 }, { unique: true });

export const LedgerEntryModel = mongoose.models['LedgerEntry'] ?? mongoose.model<EntryDoc>('LedgerEntry', entrySchema);

/** The bill fields the ledger reads. */
type BillDoc = {
  _id: Types.ObjectId;
  status: InvoiceStatus;
  number: string | null;
  invoiceDate: string | null;
  customerId: Types.ObjectId | null;
  totals: { totalPaise: number };
  paidPaise?: number;
  issuedAt: Date | null;
  cancelReason: string | null;
  pdfs?: PdfKeys;
};

const OPEN_BILL: InvoiceStatus[] = ['issued', 'partially_paid', 'paid'];
const NO_PDFS: PdfKeys = { en: null, hi: null, te: null };

const toEntry = (doc: EntryDoc & { _id: Types.ObjectId }): LedgerEntryRecord => ({
  id: doc._id.toString(),
  kind: doc.kind,
  date: doc.date,
  amountPaise: doc.amountPaise,
  paidPaise: doc.kind === 'udhaar' ? doc.paidPaise : 0,
  mode: doc.mode,
  note: doc.note,
  invoiceId: doc.invoiceId ? doc.invoiceId.toString() : null,
  invoiceNumber: doc.invoiceNumber,
  customerId: doc.customerId ? doc.customerId.toString() : null,
  voided: doc.voidedAt !== null,
  voidReason: doc.voidReason,
  createdAt: doc.createdAt,
});

const billEntry = (bill: BillDoc): LedgerEntryRecord => ({
  id: bill._id.toString(),
  kind: 'bill',
  date: bill.invoiceDate ?? '',
  amountPaise: bill.totals.totalPaise,
  paidPaise: bill.paidPaise ?? 0,
  mode: null,
  note: null,
  invoiceId: bill._id.toString(),
  invoiceNumber: bill.number,
  customerId: bill.customerId ? bill.customerId.toString() : null,
  voided: bill.status === 'cancelled',
  voidReason: bill.status === 'cancelled' ? bill.cancelReason : null,
  createdAt: bill.issuedAt ?? new Date(0),
});

const asDebt = (e: LedgerEntryRecord): Debt => ({
  id: e.id,
  date: e.date,
  order: e.createdAt.getTime(),
  amountPaise: e.amountPaise,
});
const asCredit = (e: LedgerEntryRecord): Credit => ({
  id: e.id,
  invoiceId: e.invoiceId,
  date: e.date,
  order: e.createdAt.getTime(),
  amountPaise: e.amountPaise,
});

/** Whose ledger: a customer's, or a walk-in bill's own (payments against it only). */
export type LedgerGroup = { customerId: string } | { walkInInvoiceId: string };

class NotFound extends Error {}
class WrongState extends Error {}
class TooMuch extends Error {}

/**
 * Applies the group's whole ledger again and writes every bill's paid amount and status (a changed bill
 * loses its PDFs, which showed the old amount), every udhaar entry's paid amount and the customer's
 * balance. Runs inside the caller's transaction; its first write locks the group (D15).
 */
export async function applyAgain(session: ClientSession, businessId: string, group: LedgerGroup): Promise<Applied> {
  const bid = new Types.ObjectId(businessId);
  const Invoices = mongoose.model('Invoice');
  const Customers = mongoose.model('Customer');
  const Entries = mongoose.model<EntryDoc>('LedgerEntry');

  const isCustomer = 'customerId' in group;
  const ownerId = new Types.ObjectId(isCustomer ? group.customerId : group.walkInInvoiceId);
  const lock = await (isCustomer ? Customers : Invoices).updateOne(
    { _id: ownerId, businessId: bid },
    { $inc: { ledgerVersion: 1 } },
    { session },
  );
  if (lock.matchedCount === 0) throw new NotFound();

  const bills = await Invoices.find<BillDoc>(
    isCustomer
      ? { businessId: bid, customerId: ownerId, status: { $in: OPEN_BILL } }
      : { businessId: bid, _id: ownerId, customerId: null, status: { $in: OPEN_BILL } },
    null,
    { session },
  ).lean<BillDoc[]>();
  const entries = await Entries.find(
    isCustomer
      ? { businessId: bid, customerId: ownerId, voidedAt: null }
      : { businessId: bid, invoiceId: ownerId, customerId: null, voidedAt: null },
    null,
    { session },
  ).lean<(EntryDoc & { _id: Types.ObjectId })[]>();

  const records = entries.map(toEntry);
  const debts = [...bills.map(billEntry), ...records.filter((e) => e.kind === 'udhaar')].map(asDebt);
  const credits = records.filter((e) => e.kind !== 'udhaar').map(asCredit);
  const applied = applyLedger(debts, credits);

  for (const bill of bills) {
    const paid = applied.paid.get(bill._id.toString()) ?? 0;
    const status = billStatus(bill.totals.totalPaise, paid);
    if (paid === (bill.paidPaise ?? 0) && status === bill.status) continue;
    await Invoices.updateOne(
      { _id: bill._id, businessId: bid },
      { $set: { paidPaise: paid, status, pdfs: NO_PDFS } },
      { session },
    );
  }
  for (const entry of records) {
    if (entry.kind !== 'udhaar') continue;
    const paid = applied.paid.get(entry.id) ?? 0;
    if (paid === entry.paidPaise) continue;
    await Entries.updateOne(
      { _id: new Types.ObjectId(entry.id), businessId: bid },
      { $set: { paidPaise: paid } },
      {
        session,
      },
    );
  }
  if (isCustomer) {
    await Customers.updateOne(
      { _id: ownerId, businessId: bid },
      { $set: { balancePaise: applied.balancePaise, oldestUnpaidDate: applied.oldestUnpaidDate } },
      { session },
    );
  }
  return applied;
}

const DUPLICATE_KEY = 11000;
const isDuplicateKey = (err: unknown) =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === DUPLICATE_KEY;

const sumOf = (rows: { total?: number; count?: number }[]) => ({
  total: rows[0]?.total ?? 0,
  count: rows[0]?.count ?? 0,
});

export function createMongoLedgerStore(): LedgerStore {
  const Entries = mongoose.model<EntryDoc>('LedgerEntry');
  const Invoices = mongoose.model('Invoice');
  const Customers = mongoose.model('Customer');

  /** The entry made earlier with this key, if a create failed on the unique index. */
  async function earlier(businessId: string, key: string, err: unknown): Promise<Saved> {
    if (!isDuplicateKey(err)) throw err;
    const first = await Entries.findOne({ businessId: new Types.ObjectId(businessId), idempotencyKey: key }).lean();
    if (!first) throw err;
    return { entry: toEntry(first), created: false };
  }

  /** Creates the entry and applies the ledger again, in one transaction. */
  async function create(
    businessId: string,
    key: string,
    build: (session: ClientSession) => Promise<{ doc: Omit<EntryDoc, 'createdAt'>; group: LedgerGroup }>,
  ): Promise<Saved | RecordError> {
    try {
      return await mongoose.connection.transaction(async (session) => {
        const { doc, group } = await build(session);
        const [made] = await Entries.create([doc], { session });
        if (!made) throw new Error('create returned nothing');
        await applyAgain(session, businessId, group);
        return { entry: toEntry(made.toObject()), created: true };
      });
    } catch (err) {
      if (err instanceof NotFound) return { error: 'not_found' };
      if (err instanceof WrongState) return { error: 'wrong_state' };
      if (err instanceof TooMuch) return { error: 'too_much' };
      return earlier(businessId, key, err);
    }
  }

  return {
    async record(businessId, key, input) {
      const bid = new Types.ObjectId(businessId);
      return create(businessId, key, async (session) => {
        let customerId = input.customerId ? new Types.ObjectId(input.customerId) : null;
        let invoiceNumber: string | null = null;
        if (input.invoiceId) {
          const bill = await Invoices.findOne<BillDoc>(
            { _id: new Types.ObjectId(input.invoiceId), businessId: bid },
            null,
            { session },
          ).lean<BillDoc>();
          if (!bill) throw new NotFound();
          if (!OPEN_BILL.includes(bill.status)) throw new WrongState();
          if (input.amountPaise > bill.totals.totalPaise - (bill.paidPaise ?? 0)) throw new TooMuch();
          customerId = bill.customerId;
          invoiceNumber = bill.number;
        } else if (!customerId || !(await Customers.exists({ _id: customerId, businessId: bid }).session(session))) {
          throw new NotFound();
        }
        const group: LedgerGroup = customerId
          ? { customerId: customerId.toString() }
          : { walkInInvoiceId: input.invoiceId ?? '' };
        return {
          group,
          doc: {
            businessId: bid,
            customerId,
            invoiceId: input.invoiceId ? new Types.ObjectId(input.invoiceId) : null,
            invoiceNumber,
            kind: input.kind,
            date: input.date,
            amountPaise: input.amountPaise,
            paidPaise: 0,
            mode: input.kind === 'payment' ? input.mode : null,
            note: input.note,
            idempotencyKey: key,
            voidedAt: null,
            voidReason: null,
          },
        };
      });
    },

    async addUdhaar(businessId, customerId, key, input) {
      return create(businessId, key, async () => ({
        group: { customerId },
        doc: {
          businessId: new Types.ObjectId(businessId),
          customerId: new Types.ObjectId(customerId),
          invoiceId: null,
          invoiceNumber: null,
          kind: 'udhaar',
          date: input.date,
          amountPaise: input.amountPaise,
          paidPaise: 0,
          mode: null,
          note: input.note,
          idempotencyKey: key,
          voidedAt: null,
          voidReason: null,
        },
      }));
    },

    async void(businessId, id, reason, now) {
      const bid = new Types.ObjectId(businessId);
      try {
        return await mongoose.connection.transaction(async (session) => {
          const doc = await Entries.findOneAndUpdate(
            { _id: new Types.ObjectId(id), businessId: bid, voidedAt: null },
            { $set: { voidedAt: now, voidReason: reason } },
            { returnDocument: 'after', lean: true, session },
          );
          if (!doc) {
            const exists = await Entries.exists({ _id: new Types.ObjectId(id), businessId: bid }).session(session);
            throw exists ? new WrongState() : new NotFound();
          }
          const group: LedgerGroup = doc.customerId
            ? { customerId: doc.customerId.toString() }
            : { walkInInvoiceId: doc.invoiceId?.toString() ?? '' };
          await applyAgain(session, businessId, group);
          const after = await Entries.findOne({ _id: doc._id, businessId: bid }, null, { session }).lean();
          return toEntry(after ?? doc);
        });
      } catch (err) {
        if (err instanceof NotFound) return { error: 'not_found' };
        if (err instanceof WrongState) return { error: 'already_voided' };
        throw err;
      }
    },

    async ledger(businessId, customerId) {
      const bid = new Types.ObjectId(businessId);
      const cid = new Types.ObjectId(customerId);
      if (!(await Customers.exists({ _id: cid, businessId: bid }))) return null;
      const bills = await Invoices.find<BillDoc>({
        businessId: bid,
        customerId: cid,
        status: { $in: [...OPEN_BILL, 'cancelled'] },
      }).lean<BillDoc[]>();
      const entries = (await Entries.find({ businessId: bid, customerId: cid }).lean()).map(toEntry);
      const all = [...bills.map(billEntry), ...entries];
      const live = all.filter((e) => !e.voided);
      const applied = applyLedger(
        live.filter((e) => e.kind === 'bill' || e.kind === 'udhaar').map(asDebt),
        live.filter((e) => e.kind === 'payment' || e.kind === 'adjustment').map(asCredit),
      );
      all.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.getTime() - a.createdAt.getTime());
      return {
        customerId,
        balancePaise: applied.balancePaise,
        advancePaise: applied.advancePaise,
        oldestUnpaidDate: applied.oldestUnpaidDate,
        entries: all,
      };
    },

    async invoiceEntries(businessId, invoiceId) {
      const bid = new Types.ObjectId(businessId);
      const iid = new Types.ObjectId(invoiceId);
      if (!(await Invoices.exists({ _id: iid, businessId: bid }))) return null;
      const rows = await Entries.find({ businessId: bid, invoiceId: iid }).sort({ createdAt: -1, _id: -1 }).lean();
      return rows.map(toEntry);
    },

    async entries(businessId) {
      const rows = await Entries.find({ businessId: new Types.ObjectId(businessId) }).sort({ date: 1, createdAt: 1 }).lean();
      return rows.map(toEntry);
    },

    async dashboard(businessId, today) {
      const bid = new Types.ObjectId(businessId);
      const left = { $subtract: ['$totals.totalPaise', { $ifNull: ['$paidPaise', 0] }] };
      const unpaid = { businessId: bid, status: { $in: ['issued', 'partially_paid'] } };
      const [sales, bills, overdue, udhaar] = await Promise.all([
        Invoices.aggregate<{ total: number; count: number }>([
          { $match: { businessId: bid, invoiceDate: today, status: { $in: OPEN_BILL } } },
          { $group: { _id: null, total: { $sum: '$totals.totalPaise' }, count: { $sum: 1 } } },
        ]),
        Invoices.aggregate<{ total: number }>([{ $match: unpaid }, { $group: { _id: null, total: { $sum: left } } }]),
        Invoices.aggregate<{ total: number; count: number }>([
          { $match: { ...unpaid, dueDate: { $lt: today } } },
          { $group: { _id: null, total: { $sum: left }, count: { $sum: 1 } } },
        ]),
        Entries.aggregate<{ total: number }>([
          { $match: { businessId: bid, kind: 'udhaar', voidedAt: null } },
          { $group: { _id: null, total: { $sum: { $subtract: ['$amountPaise', '$paidPaise'] } } } },
        ]),
      ]);
      return {
        todaySalesPaise: sumOf(sales).total,
        todayBillCount: sumOf(sales).count,
        receivablePaise: sumOf(bills).total + sumOf(udhaar).total,
        overduePaise: sumOf(overdue).total,
        overdueBillCount: sumOf(overdue).count,
      };
    },
  };
}
