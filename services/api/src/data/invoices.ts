import mongoose, { Schema, Types } from "mongoose";
import {
  GST_TYPES,
  STATE_CODES,
  type GstType,
  type StateCode,
} from "../domain/gst.js";
import {
  invoiceNumber,
  type DocType,
  type Discount,
  type LineAmounts,
  type Totals,
} from "../domain/invoice.js";
import type { Address } from "./accounts.js";
import { escapeRegex, UNITS, type Page, type Unit } from "./masters.js";

export const INVOICE_STATUSES = [
  "draft",
  "issued",
  "partially_paid",
  "paid",
  "cancelled",
] as const;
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
};

export type InvoiceRecord = Omit<DraftFields, "docType"> & {
  id: string;
  status: InvoiceStatus;
  docType: DocType;
  number: string | null;
  financialYear: string | null;
  invoiceDate: string | null;
  seller: PartySeller | null;
  createdAt: Date;
  issuedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
};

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
  list(
    businessId: string,
    query: InvoiceListQuery,
  ): Promise<Page<InvoiceRecord>>;
  get(businessId: string, id: string): Promise<InvoiceRecord | null>;
  /** A second call with the same key returns the first draft, with created false. */
  createDraft(
    businessId: string,
    idempotencyKey: string,
    fields: DraftFields,
  ): Promise<{ invoice: InvoiceRecord; created: boolean }>;
  saveDraft(
    businessId: string,
    id: string,
    fields: DraftFields,
  ): Promise<InvoiceRecord | null>;
  /** Numbers the draft, saves it as issued and lowers stock of tracked items, in one transaction. */
  issue(
    businessId: string,
    id: string,
    fields: IssueFields,
    now: Date,
  ): Promise<InvoiceRecord | null>;
  /** Cancels an issued invoice (its number is kept) and puts back the stock it took, in one transaction. */
  cancel(
    businessId: string,
    id: string,
    reason: string | null,
    now: Date,
  ): Promise<InvoiceRecord | null>;
}

type LineDoc = Omit<InvoiceLine, "itemId"> & { itemId: Types.ObjectId | null };
type InvoiceDoc = Omit<InvoiceRecord, "id" | "customerId" | "lines"> & {
  businessId: Types.ObjectId;
  customerId: Types.ObjectId | null;
  lines: LineDoc[];
  idempotencyKey: string;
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
  reason: "sale" | "cancel" | "manual";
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
    itemId: { type: Schema.Types.ObjectId, ref: "Item", default: null },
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
          kind: { type: String, enum: ["amount", "percent"], required: true },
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
      ref: "Business",
      required: true,
    },
    status: { type: String, enum: INVOICE_STATUSES, required: true },
    docType: {
      type: String,
      enum: ["tax_invoice", "bill_of_supply"],
      required: true,
    },
    number: { type: String, default: null },
    financialYear: { type: String, default: null },
    invoiceDate: { type: String, default: null },
    dueDate: { type: String, required: true },
    customerId: { type: Schema.Types.ObjectId, ref: "Customer", default: null },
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
    idempotencyKey: { type: String, required: true },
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
  { unique: true, partialFilterExpression: { number: { $type: "string" } } },
);

const counterSchema = new Schema<CounterDoc>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  series: { type: String, required: true },
  financialYear: { type: String, required: true },
  next: { type: Number, required: true },
});
counterSchema.index(
  { businessId: 1, series: 1, financialYear: 1 },
  { unique: true },
);

const stockMovementSchema = new Schema<StockMovementDoc>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
    },
    itemId: { type: Schema.Types.ObjectId, ref: "Item", required: true },
    qtyChange: { type: Number, required: true },
    reason: {
      type: String,
      enum: ["sale", "cancel", "manual"],
      required: true,
    },
    refId: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true },
);
stockMovementSchema.index({ businessId: 1, refId: 1 });

export const InvoiceModel =
  mongoose.models["Invoice"] ??
  mongoose.model<InvoiceDoc>("Invoice", invoiceSchema);
export const CounterModel =
  mongoose.models["Counter"] ??
  mongoose.model<CounterDoc>("Counter", counterSchema);
export const StockMovementModel =
  mongoose.models["StockMovement"] ??
  mongoose.model<StockMovementDoc>("StockMovement", stockMovementSchema);

/** The one invoice series until devices get their own (FR-10.3, Phase 7). */
const SERIES = "main";

const toAddress = (a: Address | null | undefined): Address | null =>
  a
    ? {
        line1: a.line1,
        ...(a.line2 ? { line2: a.line2 } : {}),
        city: a.city,
        pincode: a.pincode,
      }
    : null;

const toInvoice = (
  doc: InvoiceDoc & { _id: Types.ObjectId; createdAt?: Date },
): InvoiceRecord => ({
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
    discount: l.discount
      ? { kind: l.discount.kind, value: l.discount.value }
      : null,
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
  createdAt: doc.createdAt ?? new Date(0),
  issuedAt: doc.issuedAt,
  cancelledAt: doc.cancelledAt,
  cancelReason: doc.cancelReason,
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
  typeof err === "object" &&
  err !== null &&
  "code" in err &&
  err.code === DUPLICATE_KEY;

/** Thrown inside a transaction to roll it back when the invoice is not in the right state. */
class WrongState extends Error {}

export function createMongoInvoiceStore(): InvoiceStore {
  const Invoices = mongoose.model<InvoiceDoc>("Invoice");
  const Counters = mongoose.model<CounterDoc>("Counter");
  const Movements = mongoose.model<StockMovementDoc>("StockMovement");
  const Items = mongoose.model("Item");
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
                { number: new RegExp(escapeRegex(query.q), "i") },
                { "customer.name": new RegExp(escapeRegex(query.q), "i") },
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

    async createDraft(businessId, idempotencyKey, fields) {
      try {
        const doc = await Invoices.create({
          ...toDoc(fields),
          businessId: new Types.ObjectId(businessId),
          status: "draft",
          number: null,
          financialYear: null,
          invoiceDate: null,
          seller: null,
          idempotencyKey,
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
        { ...scoped(businessId, id), status: "draft" },
        { $set: toDoc(fields) },
        {
          returnDocument: "after",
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
              { upsert: true, returnDocument: "after", session, lean: true },
            );
            if (!counter) throw new Error("counter upsert returned nothing");
            const doc = await Invoices.findOneAndUpdate(
              { ...scoped(businessId, id), status: "draft" },
              {
                $set: {
                  ...toDoc(rest),
                  status: "issued",
                  number: invoiceNumber(
                    prefix,
                    fields.financialYear,
                    counter.next,
                  ),
                  financialYear: fields.financialYear,
                  invoiceDate: fields.invoiceDate,
                  seller: fields.seller,
                  issuedAt: now,
                },
              },
              {
                returnDocument: "after",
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
                      reason: "sale",
                      refId: doc._id,
                    },
                  ],
                  { session },
                );
              }
            }
            return toInvoice(doc);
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
          const doc = await Invoices.findOneAndUpdate(
            { ...scoped(businessId, id), status: "issued" },
            {
              $set: {
                status: "cancelled",
                cancelledAt: now,
                cancelReason: reason,
              },
            },
            { returnDocument: "after", lean: true, session },
          );
          if (!doc) throw new WrongState();
          // Put back exactly what Issue took, even if the item stopped tracking stock since.
          const sales = await Movements.find(
            { businessId: bid, refId: doc._id, reason: "sale" },
            null,
            { session },
          ).lean();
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
                  reason: "cancel",
                  refId: doc._id,
                },
              ],
              { session },
            );
          }
          return toInvoice(doc);
        });
      } catch (err) {
        if (err instanceof WrongState) return null;
        throw err;
      }
    },
  };
}
