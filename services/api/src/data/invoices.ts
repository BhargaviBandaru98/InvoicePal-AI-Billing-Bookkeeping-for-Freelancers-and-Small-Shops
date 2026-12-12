import { randomBytes } from 'node:crypto';
import mongoose, { Schema, Types } from 'mongoose';
import { GST_TYPES, STATE_CODES, type GstType, type StateCode } from '../domain/gst.js';
import { invoiceNumber, type DocType, type Discount, type LineAmounts, type Totals } from '../domain/invoice.js';
import type { ReminderSchedule } from '../domain/reminders.js';
import { LANGUAGES, type Address, type Language } from './accounts.js';
import { applyAgain } from './ledger.js';
import { escapeRegex, UNITS, type Page, type Unit } from './masters.js';

export const INVOICE_STATUSES = ['draft', 'issued', 'partially_paid', 'paid', 'cancelled'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export type LineFields = {
  itemId: string | null;
  name: string;
  hsnSac: string | null;
  unit: Unit;
  qty: number;
  ratePaise: number;
  rateIncludesTax: boolean;
  gstRate: number;
  discount: Discount | null;
};
export type InvoiceLine = LineFields & LineAmounts;

export type PartyCustomer = {
  name: string;
  gstin: string | null;
  stateCode: StateCode;
  address: Address | null;
};
export type PartySeller = {
  name: string;
  address: Address;
  stateCode: StateCode;
  gstType: GstType;
  gstin: string | null;
  /** The shop's billPhone and billLine (D28); null on bills issued before them. */
  phone: string | null;
  line: string | null;
};

/** What a draft save writes. Amounts are worked out by the route from the domain maths. */
export type DraftFields = {
  docType: DocType;
  dueDate: string;
  customerId: string | null;
  customer: PartyCustomer | null;
  placeOfSupply: StateCode;
  interState: boolean;
  lines: InvoiceLine[];
  totals: Totals;
  notes: string | null;
};

/** What Issue writes on top of the draft; the store adds the number in the same transaction. */
export type IssueFields = DraftFields & {
  invoiceDate: string;
  financialYear: string;
  seller: PartySeller;
  prefix: string;
  /** The customer's page and PDF language (D14). */
  language: Language;
};

export type InvoiceRecord = Omit<DraftFields, 'docType'> & {
  id: string;
  status: InvoiceStatus;
  docType: DocType;
  number: string | null;
  financialYear: string | null;
  invoiceDate: string | null;
  seller: PartySeller | null;
  /** Copied on Issue; null on a draft. */
  language: Language | null;
  /** Paid so far, kept by the ledger (D15). */
  paidPaise: number;
  /** The capture the Ledger agent drafted it from (D21); null for a bill made by hand. */
  captureId: string | null;
  createdAt: Date;
  issuedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
};

/** Storage keys of the PDFs made so far, by language. */
export type PdfKeys = Record<Language, string | null>;

/** What sharing needs: the link token and the PDFs already made. */
export type ShareInfo = { token: string; pdfs: PdfKeys };

/** A bill found by its link token, with the business it belongs to (D14). */
export type PublicInvoice = { businessId: string; invoice: InvoiceRecord; pdfs: PdfKeys };

/** 32 random URL-safe characters (192 bits). */
export const newShareToken = (): string => randomBytes(24).toString('base64url');

/** What a PDF shows that can change after Issue: a cancel, or a payment (D14, D15). */
export type PdfState = { status: InvoiceStatus; paidPaise: number };
export const pdfStateName = (state: PdfState): string => `${state.status}-${state.paidPaise}`;

/** Where a PDF is stored; the state is part of the key, so a cancelled or paid bill's PDF is a new file. */
export const pdfKey = (businessId: string, id: string, state: PdfState, language: Language): string =>
  `invoices/${businessId}/${id}/${pdfStateName(state)}-${language}.pdf`;

const NO_PDFS: PdfKeys = { en: null, hi: null, te: null };

export type InvoiceListQuery = {
  status?: InvoiceStatus | undefined;
  q?: string | undefined;
  limit: number;
  offset: number;
};

/**
 * Invoices. Every method takes the business ID first and every query filters by it.
 * Save, issue and cancel change an invoice only in the state that allows it and return null otherwise.
 */
export interface InvoiceStore {
  list(businessId: string, query: InvoiceListQuery): Promise<Page<InvoiceRecord>>;
  get(businessId: string, id: string): Promise<InvoiceRecord | null>;
  /** A second call with the same key returns the first draft, with created false. */
  createDraft(
    businessId: string,
    idempotencyKey: string,
    fields: DraftFields,
    captureId?: string,
  ): Promise<{ invoice: InvoiceRecord; created: boolean }>;
  saveDraft(businessId: string, id: string, fields: DraftFields): Promise<InvoiceRecord | null>;
  /** Numbers the draft, saves it as issued and lowers stock of tracked items, in one transaction. */
  issue(businessId: string, id: string, fields: IssueFields, now: Date): Promise<InvoiceRecord | null>;
  /** Cancels an issued invoice (its number is kept) and puts back the stock it took, in one transaction. */
  cancel(businessId: string, id: string, reason: string | null, now: Date): Promise<InvoiceRecord | null>;
  /** The link token (made now for a bill issued before links existed) and PDFs; null for a draft. */
  share(businessId: string, id: string): Promise<ShareInfo | null>;
  /**
   * The one lookup not started from a signed-in business: the customer's link. Everything after it is
   * scoped by the business ID it returns.
   */
  findByShareToken(token: string): Promise<PublicInvoice | null>;
  /** Records a PDF made for the bill in `state`; false (nothing saved) if the bill changed since. */
  setPdf(businessId: string, id: string, state: PdfState, language: Language, key: string): Promise<boolean>;
}

type LineDoc = Omit<InvoiceLine, 'itemId'> & { itemId: Types.ObjectId | null };
type InvoiceDoc = Omit<InvoiceRecord, 'id' | 'customerId' | 'lines' | 'paidPaise' | 'captureId'> & {
  paidPaise?: number;
  captureId?: Types.ObjectId | null;
  businessId: Types.ObjectId;
  customerId: Types.ObjectId | null;
  lines: LineDoc[];
  idempotencyKey: string;
  shareToken: string | null;
  pdfs: PdfKeys;
  ledgerVersion?: number;
  reminders?: ReminderSchedule | null;
};
type CounterDoc = {
  businessId: Types.ObjectId;
  series: string;
  financialYear: string;
  next: number;
};
type StockMovementDoc = {
  businessId: Types.ObjectId;
  itemId: Types.ObjectId;
  qtyChange: number;
  reason: 'sale' | 'cancel' | 'manual';
  refId: Types.ObjectId;
};

const addressSchema = new Schema<Address>(
  {
    line1: { type: String, required: true },
    line2: { type: String },
    city: { type: String, required: true },
    pincode: { type: String, required: true },
  },
  { _id: false },
);

const amount = { type: Number, required: true };
const lineSchema = new Schema<LineDoc>(
  {
    itemId: { type: Schema.Types.ObjectId, ref: 'Item', default: null },
    name: { type: String, required: true },
    hsnSac: { type: String, default: null },
    unit: { type: String, enum: UNITS, required: true },
    qty: amount,
    ratePaise: amount,
    rateIncludesTax: { type: Boolean, required: true },
    gstRate: amount,
    discount: {
      type: new Schema(
        {
          kind: { type: String, enum: ['amount', 'percent'], required: true },
          value: amount,
        },
        { _id: false },
      ),
      default: null,
    },
    grossPaise: amount,
    discountPaise: amount,
    taxablePaise: amount,
    cgstPaise: amount,
    sgstPaise: amount,
    igstPaise: amount,
    totalPaise: amount,
  },
  { _id: false },
);

const invoiceSchema = new Schema<InvoiceDoc>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
    },
    status: { type: String, enum: INVOICE_STATUSES, required: true },
    docType: {
      type: String,
      enum: ['tax_invoice', 'bill_of_supply'],
      required: true,
    },
    number: { type: String, default: null },
    financialYear: { type: String, default: null },
    invoiceDate: { type: String, default: null },
    dueDate: { type: String, required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    customer: {
      type: new Schema<PartyCustomer>(
        {
          name: { type: String, required: true },
          gstin: { type: String, default: null },
          stateCode: { type: String, enum: STATE_CODES, required: true },
          address: { type: addressSchema, default: null },
        },
        { _id: false },
      ),
      default: null,
    },
    seller: {
      type: new Schema<PartySeller>(
        {
          name: { type: String, required: true },
          address: { type: addressSchema, required: true },
          stateCode: { type: String, enum: STATE_CODES, required: true },
          gstType: { type: String, enum: GST_TYPES, required: true },
          gstin: { type: String, default: null },
          phone: { type: String, default: null },
          line: { type: String, default: null },
        },
        { _id: false },
      ),
      default: null,
    },
    placeOfSupply: { type: String, enum: STATE_CODES, required: true },
    interState: { type: Boolean, required: true },
    lines: { type: [lineSchema], default: [] },
    totals: {
      taxablePaise: amount,
      cgstPaise: amount,
      sgstPaise: amount,
      igstPaise: amount,
      subtotalPaise: amount,
      roundOffPaise: amount,
      totalPaise: amount,
    },
    notes: { type: String, default: null },
    language: { type: String, enum: LANGUAGES, default: null },
    idempotencyKey: { type: String, required: true },
    captureId: { type: Schema.Types.ObjectId, default: null },
    shareToken: { type: String, default: null },
    pdfs: {
      en: { type: String, default: null },
      hi: { type: String, default: null },
      te: { type: String, default: null },
    },
    // Kept by the ledger (D15); ledgerVersion locks a walk-in bill while its payments change.
    paidPaise: { type: Number, default: 0 },
    ledgerVersion: { type: Number, default: 0 },
    // The bill's own reminder schedule (D25), read and written by data/reminders.ts; null uses the shop's.
    reminders: {
      type: new Schema<ReminderSchedule>(
        { enabled: { type: Boolean, required: true }, daysFromDue: { type: [Number], required: true } },
        { _id: false },
      ),
      default: null,
    },
    issuedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: null },
  },
  { timestamps: true },
);
invoiceSchema.index({ businessId: 1, createdAt: -1, _id: -1 });
// A retried create finds the first draft instead of making a second one.
invoiceSchema.index({ businessId: 1, idempotencyKey: 1 }, { unique: true });
// Belt and braces for FR-2.3: one number per business, whatever happens to the counter.
invoiceSchema.index(
  { businessId: 1, number: 1 },
  { unique: true, partialFilterExpression: { number: { $type: 'string' } } },
);

// The customer's link finds one bill.
invoiceSchema.index({ shareToken: 1 }, { unique: true, partialFilterExpression: { shareToken: { $type: 'string' } } });

const counterSchema = new Schema<CounterDoc>({
  businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true },
  series: { type: String, required: true },
  financialYear: { type: String, required: true },
  next: { type: Number, required: true },
});
counterSchema.index({ businessId: 1, series: 1, financialYear: 1 }, { unique: true });

const stockMovementSchema = new Schema<StockMovementDoc>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
    },
    itemId: { type: Schema.Types.ObjectId, ref: 'Item', required: true },
    qtyChange: { type: Number, required: true },
    reason: {
      type: String,
      enum: ['sale', 'cancel', 'manual'],
      required: true,
    },
    refId: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true },
);
stockMovementSchema.index({ businessId: 1, refId: 1 });

export const InvoiceModel = mongoose.models['Invoice'] ?? mongoose.model<InvoiceDoc>('Invoice', invoiceSchema);
export const CounterModel = mongoose.models['Counter'] ?? mongoose.model<CounterDoc>('Counter', counterSchema);
export const StockMovementModel =
  mongoose.models['StockMovement'] ?? mongoose.model<StockMovementDoc>('StockMovement', stockMovementSchema);

/** The one invoice series until devices get their own (FR-10.3, Phase 7). */
const SERIES = 'main';

const toAddress = (a: Address | null | undefined): Address | null =>
  a
    ? {
        line1: a.line1,
        ...(a.line2 ? { line2: a.line2 } : {}),
        city: a.city,
        pincode: a.pincode,
      }
    : null;

const toInvoice = (doc: InvoiceDoc & { _id: Types.ObjectId; createdAt?: Date }): InvoiceRecord => ({
  id: doc._id.toString(),
  status: doc.status,
  docType: doc.docType,
  number: doc.number,
  financialYear: doc.financialYear,
  invoiceDate: doc.invoiceDate,
  dueDate: doc.dueDate,
  customerId: doc.customerId ? doc.customerId.toString() : null,
  customer: doc.customer
    ? {
        name: doc.customer.name,
        gstin: doc.customer.gstin,
        stateCode: doc.customer.stateCode,
        address: toAddress(doc.customer.address),
      }
    : null,
  seller: doc.seller
    ? {
        name: doc.seller.name,
        address: toAddress(doc.seller.address) ?? doc.seller.address,
        stateCode: doc.seller.stateCode,
        gstType: doc.seller.gstType,
        gstin: doc.seller.gstin,
        phone: doc.seller.phone ?? null,
        line: doc.seller.line ?? null,
      }
    : null,
  placeOfSupply: doc.placeOfSupply,
  interState: doc.interState,
  lines: doc.lines.map((l) => ({
    itemId: l.itemId ? l.itemId.toString() : null,
    name: l.name,
    hsnSac: l.hsnSac,
    unit: l.unit,
    qty: l.qty,
    ratePaise: l.ratePaise,
    rateIncludesTax: l.rateIncludesTax,
    gstRate: l.gstRate,
    discount: l.discount ? { kind: l.discount.kind, value: l.discount.value } : null,
    grossPaise: l.grossPaise,
    discountPaise: l.discountPaise,
    taxablePaise: l.taxablePaise,
    cgstPaise: l.cgstPaise,
    sgstPaise: l.sgstPaise,
    igstPaise: l.igstPaise,
    totalPaise: l.totalPaise,
  })),
  totals: {
    taxablePaise: doc.totals.taxablePaise,
    cgstPaise: doc.totals.cgstPaise,
    sgstPaise: doc.totals.sgstPaise,
    igstPaise: doc.totals.igstPaise,
    subtotalPaise: doc.totals.subtotalPaise,
    roundOffPaise: doc.totals.roundOffPaise,
    totalPaise: doc.totals.totalPaise,
  },
  notes: doc.notes,
  language: doc.language ?? null,
  paidPaise: doc.paidPaise ?? 0,
  captureId: doc.captureId ? doc.captureId.toString() : null,
  createdAt: doc.createdAt ?? new Date(0),
  issuedAt: doc.issuedAt,
  cancelledAt: doc.cancelledAt,
  cancelReason: doc.cancelReason,
});

const toPdfs = (pdfs: Partial<PdfKeys> | null | undefined): PdfKeys => ({
  en: pdfs?.en ?? null,
  hi: pdfs?.hi ?? null,
  te: pdfs?.te ?? null,
});

const toDoc = (fields: DraftFields) => ({
  ...fields,
  customerId: fields.customerId ? new Types.ObjectId(fields.customerId) : null,
  lines: fields.lines.map((l) => ({
    ...l,
    itemId: l.itemId ? new Types.ObjectId(l.itemId) : null,
  })),
});

const DUPLICATE_KEY = 11000;
const isDuplicateKey = (err: unknown) =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === DUPLICATE_KEY;

/** Thrown inside a transaction to roll it back when the invoice is not in the right state. */
class WrongState extends Error {}

export function createMongoInvoiceStore(): InvoiceStore {
  const Invoices = mongoose.model<InvoiceDoc>('Invoice');
  const Counters = mongoose.model<CounterDoc>('Counter');
  const Movements = mongoose.model<StockMovementDoc>('StockMovement');
  const Items = mongoose.model('Item');
  const scoped = (businessId: string, id: string) => ({
    _id: new Types.ObjectId(id),
    businessId: new Types.ObjectId(businessId),
  });

  return {
    async list(businessId, query) {
      const filter = {
        businessId: new Types.ObjectId(businessId),
        ...(query.status ? { status: query.status } : {}),
        ...(query.q
          ? {
              $or: [
                { number: new RegExp(escapeRegex(query.q), 'i') },
                { 'customer.name': new RegExp(escapeRegex(query.q), 'i') },
              ],
            }
          : {}),
      };
      const rows = await Invoices.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(query.offset)
        .limit(query.limit + 1)
        .lean();
      const more = rows.length > query.limit;
      return {
        data: (more ? rows.slice(0, query.limit) : rows).map(toInvoice),
        nextOffset: more ? query.offset + query.limit : null,
      };
    },

    async get(businessId, id) {
      const doc = await Invoices.findOne(scoped(businessId, id)).lean();
      return doc ? toInvoice(doc) : null;
    },

    async createDraft(businessId, idempotencyKey, fields, captureId) {
      try {
        const doc = await Invoices.create({
          ...toDoc(fields),
          businessId: new Types.ObjectId(businessId),
          captureId: captureId ? new Types.ObjectId(captureId) : null,
          status: 'draft',
          number: null,
          financialYear: null,
          invoiceDate: null,
          seller: null,
          language: null,
          idempotencyKey,
          shareToken: null,
          pdfs: NO_PDFS,
          paidPaise: 0,
          issuedAt: null,
          cancelledAt: null,
          cancelReason: null,
        });
        return { invoice: toInvoice(doc.toObject()), created: true };
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
        const first = await Invoices.findOne({
          businessId: new Types.ObjectId(businessId),
          idempotencyKey,
        }).lean();
        if (!first) throw err;
        return { invoice: toInvoice(first), created: false };
      }
    },

    async saveDraft(businessId, id, fields) {
      const doc = await Invoices.findOneAndUpdate(
        { ...scoped(businessId, id), status: 'draft' },
        { $set: toDoc(fields) },
        {
          returnDocument: 'after',
          lean: true,
          runValidators: true,
        },
      );
      return doc ? toInvoice(doc) : null;
    },

    async issue(businessId, id, fields, now) {
      const { prefix, ...rest } = fields;
      const bid = new Types.ObjectId(businessId);
      // Two first-of-the-year issues can both try to create the counter; the loser retries.
      for (let attempt = 1; ; attempt++) {
        try {
          return await mongoose.connection.transaction(async (session) => {
            const counter = await Counters.findOneAndUpdate(
              {
                businessId: bid,
                series: SERIES,
                financialYear: fields.financialYear,
              },
              { $inc: { next: 1 } },
              { upsert: true, returnDocument: 'after', session, lean: true },
            );
            if (!counter) throw new Error('counter upsert returned nothing');
            const doc = await Invoices.findOneAndUpdate(
              { ...scoped(businessId, id), status: 'draft' },
              {
                $set: {
                  ...toDoc(rest),
                  status: 'issued',
                  number: invoiceNumber(prefix, fields.financialYear, counter.next),
                  financialYear: fields.financialYear,
                  invoiceDate: fields.invoiceDate,
                  seller: fields.seller,
                  language: fields.language,
                  shareToken: newShareToken(),
                  pdfs: NO_PDFS,
                  issuedAt: now,
                },
              },
              {
                returnDocument: 'after',
                lean: true,
                runValidators: true,
                session,
              },
            );
            if (!doc) throw new WrongState();
            for (const line of doc.lines) {
              if (!line.itemId) continue;
              const changed = await Items.updateOne(
                { _id: line.itemId, businessId: bid, trackStock: true },
                { $inc: { stockQty: -line.qty } },
                { session },
              );
              if (changed.modifiedCount === 1) {
                await Movements.create(
                  [
                    {
                      businessId: bid,
                      itemId: line.itemId,
                      qtyChange: -line.qty,
                      reason: 'sale',
                      refId: doc._id,
                    },
                  ],
                  { session },
                );
              }
            }
            if (!doc.customerId) return toInvoice(doc);
            // Advance credit the customer has pays the new bill at once (D15).
            await applyAgain(session, businessId, { customerId: doc.customerId.toString() });
            const after = await Invoices.findOne({ _id: doc._id, businessId: bid }, null, { session }).lean();
            return toInvoice(after ?? doc);
          });
        } catch (err) {
          if (err instanceof WrongState) return null;
          if (isDuplicateKey(err) && attempt < 3) continue;
          throw err;
        }
      }
    },

    async cancel(businessId, id, reason, now) {
      const bid = new Types.ObjectId(businessId);
      try {
        return await mongoose.connection.transaction(async (session) => {
          // Only a bill with nothing paid on it: 'issued' (D15).
          const doc = await Invoices.findOneAndUpdate(
            { ...scoped(businessId, id), status: 'issued' },
            {
              $set: {
                status: 'cancelled',
                cancelledAt: now,
                cancelReason: reason,
                // The issued PDFs no longer match; the next ones carry the Cancelled stamp.
                pdfs: NO_PDFS,
              },
            },
            { returnDocument: 'after', lean: true, session },
          );
          if (!doc) throw new WrongState();
          // Put back exactly what Issue took, even if the item stopped tracking stock since.
          const sales = await Movements.find({ businessId: bid, refId: doc._id, reason: 'sale' }, null, {
            session,
          }).lean();
          for (const sale of sales) {
            await Items.updateOne(
              { _id: sale.itemId, businessId: bid },
              { $inc: { stockQty: -sale.qtyChange } },
              { session },
            );
            await Movements.create(
              [
                {
                  businessId: bid,
                  itemId: sale.itemId,
                  qtyChange: -sale.qtyChange,
                  reason: 'cancel',
                  refId: doc._id,
                },
              ],
              { session },
            );
          }
          // The bill no longer counts; the customer's balance and their other bills are worked out again.
          if (doc.customerId) await applyAgain(session, businessId, { customerId: doc.customerId.toString() });
          return toInvoice(doc);
        });
      } catch (err) {
        if (err instanceof WrongState) return null;
        throw err;
      }
    },

    async share(businessId, id) {
      const filter = { ...scoped(businessId, id), status: { $ne: 'draft' as const } };
      let doc = await Invoices.findOne(filter).lean();
      if (!doc) return null;
      if (!doc.shareToken) {
        // Only one of two racing calls sets it; both then read the same token.
        await Invoices.updateOne({ ...filter, shareToken: null }, { $set: { shareToken: newShareToken() } });
        doc = await Invoices.findOne(filter).lean();
        if (!doc?.shareToken) return null;
      }
      return { token: doc.shareToken, pdfs: toPdfs(doc.pdfs) };
    },

    async findByShareToken(token) {
      const doc = await Invoices.findOne({ shareToken: token, status: { $ne: 'draft' as const } }).lean();
      return doc ? { businessId: doc.businessId.toString(), invoice: toInvoice(doc), pdfs: toPdfs(doc.pdfs) } : null;
    },

    async setPdf(businessId, id, state, language, key) {
      const result = await Invoices.updateOne(
        {
          ...scoped(businessId, id),
          status: state.status,
          // Bills issued before payments existed have no paidPaise yet.
          paidPaise: state.paidPaise === 0 ? { $in: [0, null] } : state.paidPaise,
        },
        { $set: { [`pdfs.${language}`]: key } },
      );
      return result.matchedCount === 1;
    },
  };
}
