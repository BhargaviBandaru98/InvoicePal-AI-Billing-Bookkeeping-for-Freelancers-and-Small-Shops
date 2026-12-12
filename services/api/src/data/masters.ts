import mongoose, { Schema, Types } from 'mongoose';
import { STATE_CODES, type StateCode } from '../domain/gst.js';
import { LANGUAGES, type Address, type Language } from './accounts.js';
import { StockMovementModel, type StockMovementDoc } from './stock-movements.js';

/** Units as GST Unit Quantity Codes (UQC), decision D12. OTH covers services and anything else. */
export const UNITS = ['PCS', 'KGS', 'GMS', 'QTL', 'LTR', 'MLT', 'MTR', 'BOX', 'PAC', 'DOZ', 'BAG', 'BTL', 'SET', 'PRS', 'OTH'] as const;
export type Unit = (typeof UNITS)[number];

export type CustomerFields = {
  name: string;
  whatsapp: string | null;
  gstin: string | null;
  stateCode: StateCode;
  address: Address | null;
  language: Language;
  /** The customer asked for no payment reminders (FR-4.5). */
  remindersOff: boolean;
};
export type CustomerSave = CustomerFields & { archived: boolean };
/** The ledger figures are written only by the ledger (D15), never by a customer save. */
export type CustomerRecord = CustomerSave & { id: string; balancePaise: number; oldestUnpaidDate: string | null };

/** Money is whole paise, quantities are thousandths of the unit, GST rate is hundredths of a percent. */
export type ItemFields = {
  name: string;
  aliases: string[];
  hsnSac: string | null;
  unit: Unit;
  ratePaise: number;
  rateIncludesTax: boolean;
  gstRate: number;
  trackStock: boolean;
  lowStockAt: number | null;
};
export type ItemCreateFields = ItemFields & { stockQty: number };
export type ItemSave = ItemFields & { archived: boolean };
export type ItemRecord = ItemSave & { id: string; stockQty: number };

/** Stock added, taken away, or counted on the shelf (D32). */
export const STOCK_ACTIONS = ['add', 'remove', 'count'] as const;
export type StockAdjustment = { action: (typeof STOCK_ACTIONS)[number]; qty: number };

/** By how much an adjustment changes the stock. */
export const stockChange = ({ action, qty }: StockAdjustment, stockQty: number): number =>
  action === 'count' ? qty - stockQty : action === 'add' ? qty : -qty;

export type ListQuery = { q?: string | undefined; includeArchived: boolean; limit: number; offset: number };
export type Page<T> = { data: T[]; nextOffset: number | null };
/** What the parser matches spoken names against (D17): every customer and item not archived. */
export type MatchNames = {
  customers: { id: string; name: string }[];
  items: { id: string; name: string; aliases: string[]; unit: Unit; ratePaise: number }[];
};

/**
 * Customers and items. Every method takes the business ID first and every query filters by it,
 * so one shop can never see or change another's records.
 */
export interface MasterStore {
  listCustomers(businessId: string, query: ListQuery): Promise<Page<CustomerRecord>>;
  getCustomer(businessId: string, id: string): Promise<CustomerRecord | null>;
  createCustomer(businessId: string, fields: CustomerFields): Promise<CustomerRecord>;
  saveCustomer(businessId: string, id: string, fields: CustomerSave): Promise<CustomerRecord | null>;
  listItems(businessId: string, query: ListQuery & { lowStock?: boolean }): Promise<Page<ItemRecord>>;
  getItem(businessId: string, id: string): Promise<ItemRecord | null>;
  createItem(businessId: string, fields: ItemCreateFields): Promise<ItemRecord>;
  /** Saves everything except the stock quantity, which only stock adjustments change (D6). */
  saveItem(businessId: string, id: string, fields: ItemSave): Promise<ItemRecord | null>;
  /**
   * Changes the stock by hand and records it as a movement, in one transaction (D32). A repeat with the same key
   * changes nothing more. Null: no such item, or its stock is not tracked.
   */
  adjustStock(businessId: string, id: string, idempotencyKey: string, adjustment: StockAdjustment): Promise<ItemRecord | null>;
  /** How many items are at or below their low-stock level (FR-9.2). */
  countLowStock(businessId: string): Promise<number>;
  namesForMatching(businessId: string): Promise<MatchNames>;
}

type CustomerDoc = CustomerSave & {
  businessId: Types.ObjectId;
  balancePaise?: number;
  oldestUnpaidDate?: string | null;
  ledgerVersion?: number;
};
type ItemDoc = ItemSave & { businessId: Types.ObjectId; stockQty: number };

const addressSchema = new Schema<Address>(
  {
    line1: { type: String, required: true },
    line2: { type: String },
    city: { type: String, required: true },
    pincode: { type: String, required: true },
  },
  { _id: false },
);

const customerSchema = new Schema<CustomerDoc>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true },
    name: { type: String, required: true },
    whatsapp: { type: String, default: null },
    gstin: { type: String, default: null },
    stateCode: { type: String, enum: STATE_CODES, required: true },
    address: { type: addressSchema, default: null },
    language: { type: String, enum: LANGUAGES, required: true },
    remindersOff: { type: Boolean, default: false },
    archived: { type: Boolean, required: true, default: false },
    // Kept by the ledger (D15); ledgerVersion is written first in every ledger change to lock the customer.
    balancePaise: { type: Number, default: 0 },
    oldestUnpaidDate: { type: String, default: null },
    ledgerVersion: { type: Number, default: 0 },
  },
  { timestamps: true },
);
customerSchema.index({ businessId: 1, name: 1 });

const itemSchema = new Schema<ItemDoc>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true },
    name: { type: String, required: true },
    aliases: { type: [String], default: [] },
    hsnSac: { type: String, default: null },
    unit: { type: String, enum: UNITS, required: true },
    ratePaise: { type: Number, required: true, min: 0 },
    rateIncludesTax: { type: Boolean, required: true },
    gstRate: { type: Number, required: true, min: 0, max: 10_000 },
    trackStock: { type: Boolean, required: true, default: false },
    stockQty: { type: Number, required: true, default: 0 },
    lowStockAt: { type: Number, default: null },
    archived: { type: Boolean, required: true, default: false },
  },
  { timestamps: true },
);
itemSchema.index({ businessId: 1, name: 1 });

export const CustomerModel = mongoose.models['Customer'] ?? mongoose.model<CustomerDoc>('Customer', customerSchema);
export const ItemModel = mongoose.models['Item'] ?? mongoose.model<ItemDoc>('Item', itemSchema);

const toAddress = (a: Address | null | undefined): Address | null =>
  a ? { line1: a.line1, ...(a.line2 ? { line2: a.line2 } : {}), city: a.city, pincode: a.pincode } : null;

const toCustomer = (doc: CustomerDoc & { _id: Types.ObjectId }): CustomerRecord => ({
  id: doc._id.toString(),
  name: doc.name,
  whatsapp: doc.whatsapp,
  gstin: doc.gstin,
  stateCode: doc.stateCode,
  address: toAddress(doc.address),
  language: doc.language,
  remindersOff: doc.remindersOff ?? false,
  archived: doc.archived,
  balancePaise: doc.balancePaise ?? 0,
  oldestUnpaidDate: doc.oldestUnpaidDate ?? null,
});

const toItem = (doc: ItemDoc & { _id: Types.ObjectId }): ItemRecord => ({
  id: doc._id.toString(),
  name: doc.name,
  aliases: [...doc.aliases],
  hsnSac: doc.hsnSac,
  unit: doc.unit,
  ratePaise: doc.ratePaise,
  rateIncludesTax: doc.rateIncludesTax,
  gstRate: doc.gstRate,
  trackStock: doc.trackStock,
  stockQty: doc.stockQty,
  lowStockAt: doc.lowStockAt,
  archived: doc.archived,
});

/** Escapes text for use inside a regular expression, so a search can never be a pattern. */
export const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Sorting by name ignores case, so "apple" and "Banana" sort as a person expects. */
const BY_NAME = { locale: 'en', strength: 2 } as const;

const listFilter = (businessId: string, query: ListQuery, searchFields: (q: string) => object[]) => ({
  businessId: new Types.ObjectId(businessId),
  ...(query.includeArchived ? {} : { archived: false }),
  ...(query.q ? { $or: searchFields(query.q) } : {}),
});

/** Items whose stock is tracked and at or below the level the owner set. */
const LOW_STOCK = { trackStock: true, lowStockAt: { $ne: null }, $expr: { $lte: ['$stockQty', '$lowStockAt'] } };

const DUPLICATE_KEY = 11000;
const isDuplicateKey = (err: unknown) =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === DUPLICATE_KEY;

/** Fetches one extra row to know whether another page follows. */
function page<T>(rows: T[], query: ListQuery): Page<T> {
  const more = rows.length > query.limit;
  return { data: more ? rows.slice(0, query.limit) : rows, nextOffset: more ? query.offset + query.limit : null };
}

export function createMongoMasterStore(): MasterStore {
  const Customers = mongoose.model<CustomerDoc>('Customer');
  const Items = mongoose.model<ItemDoc>('Item');
  const Movements: mongoose.Model<StockMovementDoc> = StockMovementModel;
  const scoped = (businessId: string, id: string) => ({
    _id: new Types.ObjectId(id),
    businessId: new Types.ObjectId(businessId),
  });

  return {
    async listCustomers(businessId, query) {
      const filter = listFilter(businessId, query, (q) => {
        const match = new RegExp(escapeRegex(q), 'i');
        return /^[0-9]+$/.test(q) ? [{ name: match }, { whatsapp: match }] : [{ name: match }];
      });
      const rows = await Customers.find(filter)
        .collation(BY_NAME)
        .sort({ name: 1, _id: 1 })
        .skip(query.offset)
        .limit(query.limit + 1)
        .lean();
      return page(rows.map(toCustomer), query);
    },

    async getCustomer(businessId, id) {
      const doc = await Customers.findOne(scoped(businessId, id)).lean();
      return doc ? toCustomer(doc) : null;
    },

    async createCustomer(businessId, fields) {
      const doc = await Customers.create({ ...fields, archived: false, businessId: new Types.ObjectId(businessId) });
      return toCustomer(doc.toObject());
    },

    async saveCustomer(businessId, id, fields) {
      const doc = await Customers.findOneAndUpdate(scoped(businessId, id), { $set: fields }, {
        returnDocument: 'after',
        lean: true,
        runValidators: true,
      });
      return doc ? toCustomer(doc) : null;
    },

    async listItems(businessId, query) {
      const search = listFilter(businessId, query, (q) => {
        const match = new RegExp(escapeRegex(q), 'i');
        return [{ name: match }, { aliases: match }];
      });
      const filter = query.lowStock ? { ...search, ...LOW_STOCK } : search;
      const rows = await Items.find(filter)
        .collation(BY_NAME)
        .sort({ name: 1, _id: 1 })
        .skip(query.offset)
        .limit(query.limit + 1)
        .lean();
      return page(rows.map(toItem), query);
    },

    async getItem(businessId, id) {
      const doc = await Items.findOne(scoped(businessId, id)).lean();
      return doc ? toItem(doc) : null;
    },

    async createItem(businessId, fields) {
      const doc = await Items.create({ ...fields, archived: false, businessId: new Types.ObjectId(businessId) });
      return toItem(doc.toObject());
    },

    async saveItem(businessId, id, fields) {
      // fields has no stockQty, so $set never touches the stock.
      const doc = await Items.findOneAndUpdate(scoped(businessId, id), { $set: fields }, {
        returnDocument: 'after',
        lean: true,
        runValidators: true,
      });
      return doc ? toItem(doc) : null;
    },

    async adjustStock(businessId, id, idempotencyKey, adjustment) {
      const bid = new Types.ObjectId(businessId);
      try {
        return await mongoose.connection.transaction(async (session) => {
          const tracked = { ...scoped(businessId, id), trackStock: true };
          const before = await Items.findOne(tracked, null, { session }).lean();
          if (!before) return null;
          if (await Movements.exists({ businessId: bid, idempotencyKey }).session(session)) return toItem(before);
          const qtyChange = stockChange(adjustment, before.stockQty);
          // A bill issued at the same moment changes the same item: one of the two transactions is run again.
          const doc = await Items.findOneAndUpdate(
            tracked,
            { $inc: { stockQty: qtyChange } },
            { returnDocument: 'after', lean: true, session },
          );
          await Movements.create(
            [{ businessId: bid, itemId: before._id, qtyChange, reason: 'manual', refId: null, idempotencyKey }],
            { session },
          );
          return doc ? toItem(doc) : null;
        });
      } catch (err) {
        // Two requests with one key at the same moment: the other one made the change.
        if (isDuplicateKey(err)) return this.getItem(businessId, id);
        throw err;
      }
    },

    countLowStock: (businessId) =>
      Items.countDocuments({ businessId: new Types.ObjectId(businessId), archived: false, ...LOW_STOCK }),

    async namesForMatching(businessId) {
      const filter = { businessId: new Types.ObjectId(businessId), archived: false };
      const [customers, items] = await Promise.all([
        Customers.find(filter, { name: 1 }).lean(),
        Items.find(filter, { name: 1, aliases: 1, unit: 1, ratePaise: 1 }).lean(),
      ]);
      return {
        customers: customers.map((c) => ({ id: c._id.toString(), name: c.name })),
        items: items.map((i) => ({
          id: i._id.toString(),
          name: i.name,
          aliases: [...i.aliases],
          unit: i.unit,
          ratePaise: i.ratePaise,
        })),
      };
    },
  };
}
