import mongoose, { Schema, Types } from 'mongoose';
import { EXPENSE_CATEGORIES, type CategoryChoice, type ExpenseCategory } from '../domain/expenses.js';
import { PAYMENT_MODES, type PaymentMode } from './ledger.js';
import { UNITS, type Unit } from './masters.js';
import { StockMovementModel, type StockMovementDoc } from './stock-movements.js';

/** One item a stock purchase brought in (D39), with its name and unit when saved. */
export type StockLine = { itemId: string; name: string; unit: Unit; qty: number };

export type ExpenseFields = {
  date: string;
  vendor: string | null;
  /** What was paid, GST included. */
  amountPaise: number;
  gstPaise: number;
  category: ExpenseCategory;
  /** The owner's own category name; only with category other. */
  ownCategory: string | null;
  mode: PaymentMode;
  note: string | null;
  /** The expense capture whose bill photo this expense keeps (D30). */
  captureId: string | null;
  stockLines: StockLine[];
};
export type ExpenseRecord = ExpenseFields & { id: string };
/** A change; without stockLines the saved ones stay, so an older app changes no stock. */
export type ExpenseChange = Omit<ExpenseFields, 'stockLines'> & { stockLines?: StockLine[] | undefined };
export type ExpenseVendor = CategoryChoice & { name: string };

/** The form offers the vendors paid last; only so many are useful in a list. */
const VENDORS_MAX = 200;

/** Expenses of one business (F6, D27): every method takes the business ID first and every query filters by it. */
export interface ExpenseStore {
  /** A second call with the same key returns the first expense, with created false. */
  create(
    businessId: string,
    idempotencyKey: string,
    fields: ExpenseFields,
  ): Promise<{ expense: ExpenseRecord; created: boolean }>;
  get(businessId: string, id: string): Promise<ExpenseRecord | null>;
  save(businessId: string, id: string, fields: ExpenseChange): Promise<ExpenseRecord | null>;
  /** False if there is no such expense. */
  remove(businessId: string, id: string): Promise<boolean>;
  /** All expenses dated from one day to another, both included, newest first. */
  between(businessId: string, from: string, to: string): Promise<ExpenseRecord[]>;
  /** Each vendor with the category of their expense saved last, the latest vendor first (FR-6.3). */
  vendors(businessId: string): Promise<ExpenseVendor[]>;
  /** The owner's own category names in use, A to Z. */
  ownCategories(businessId: string): Promise<string[]>;
}

type StockLineDoc = Omit<StockLine, 'itemId'> & { itemId: Types.ObjectId };
type ExpenseDoc = Omit<ExpenseFields, 'captureId' | 'stockLines'> & {
  captureId: Types.ObjectId | null;
  stockLines?: StockLineDoc[];
  businessId: Types.ObjectId; idempotencyKey: string };

const expenseSchema = new Schema<ExpenseDoc>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true },
    idempotencyKey: { type: String, required: true },
    date: { type: String, required: true },
    vendor: { type: String, default: null },
    amountPaise: { type: Number, required: true, min: 1 },
    gstPaise: { type: Number, required: true, min: 0 },
    category: { type: String, enum: EXPENSE_CATEGORIES, required: true },
    ownCategory: { type: String, default: null },
    mode: { type: String, enum: PAYMENT_MODES, required: true },
    note: { type: String, default: null },
    captureId: { type: Schema.Types.ObjectId, ref: 'Capture', default: null },
    stockLines: {
      type: [
        new Schema<StockLineDoc>(
          {
            itemId: { type: Schema.Types.ObjectId, ref: 'Item', required: true },
            name: { type: String, required: true },
            unit: { type: String, enum: UNITS, required: true },
            qty: { type: Number, required: true, min: 1 },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);
expenseSchema.index({ businessId: 1, date: -1 });
// A retried request finds the first expense instead of recording the money twice.
expenseSchema.index({ businessId: 1, idempotencyKey: 1 }, { unique: true });

export const ExpenseModel = mongoose.models['Expense'] ?? mongoose.model<ExpenseDoc>('Expense', expenseSchema);

const toExpense = (doc: ExpenseDoc & { _id: Types.ObjectId }): ExpenseRecord => ({
  id: doc._id.toString(),
  date: doc.date,
  vendor: doc.vendor,
  amountPaise: doc.amountPaise,
  gstPaise: doc.gstPaise,
  category: doc.category,
  ownCategory: doc.ownCategory,
  mode: doc.mode,
  note: doc.note,
  // Expenses saved before D30 have no such field.
  captureId: doc.captureId?.toString() ?? null,
  // ... nor these before D39.
  stockLines: (doc.stockLines ?? []).map((l) => ({ itemId: l.itemId.toString(), name: l.name, unit: l.unit, qty: l.qty })),
});

const toDoc = ({ captureId, stockLines, ...fields }: ExpenseChange) => ({
  ...fields,
  captureId: captureId === null ? null : new Types.ObjectId(captureId),
  ...(stockLines
    ? { stockLines: stockLines.map((l) => ({ ...l, itemId: new Types.ObjectId(l.itemId) })) }
    : {}),
});

const DUPLICATE_KEY = 11000;
const isDuplicateKey = (err: unknown) =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === DUPLICATE_KEY;

export function createMongoExpenseStore(): ExpenseStore {
  const Expenses = mongoose.model<ExpenseDoc>('Expense');
  const Items = mongoose.model('Item');
  const Movements: mongoose.Model<StockMovementDoc> = StockMovementModel;

  /**
   * Makes the stock agree with a purchase's lines (D39): what its movements put in so far is taken out, and its lines
   * now put in. Only items that track stock change, as with a bill. Movements are only added, so the history stays.
   */
  async function restock(bid: Types.ObjectId, expenseId: Types.ObjectId, lines: readonly StockLineDoc[], session: mongoose.ClientSession) {
    const applied = new Map<string, number>();
    for (const m of await Movements.find({ businessId: bid, refId: expenseId, reason: 'purchase' }, null, { session }).lean()) {
      applied.set(m.itemId.toString(), (applied.get(m.itemId.toString()) ?? 0) + m.qtyChange);
    }
    const wanted = new Map<string, number>();
    for (const line of lines) {
      const tracked = await Items.exists({ _id: line.itemId, businessId: bid, trackStock: true }).session(session);
      if (tracked) wanted.set(line.itemId.toString(), (wanted.get(line.itemId.toString()) ?? 0) + line.qty);
    }
    for (const itemId of new Set([...applied.keys(), ...wanted.keys()])) {
      const qtyChange = (wanted.get(itemId) ?? 0) - (applied.get(itemId) ?? 0);
      if (qtyChange === 0) continue;
      const _id = new Types.ObjectId(itemId);
      await Items.updateOne({ _id, businessId: bid }, { $inc: { stockQty: qtyChange } }, { session });
      await Movements.create([{ businessId: bid, itemId: _id, qtyChange, reason: 'purchase', refId: expenseId }], { session });
    }
  }
  const one = (businessId: string, id: string) => ({
    _id: new Types.ObjectId(id),
    businessId: new Types.ObjectId(businessId),
  });

  return {
    async create(businessId, idempotencyKey, fields) {
      const bid = new Types.ObjectId(businessId);
      try {
        return await mongoose.connection.transaction(async (session) => {
          const [doc] = await Expenses.create([{ ...toDoc(fields), businessId: bid, idempotencyKey }], { session });
          if (!doc) throw new Error('expense not created');
          await restock(bid, doc._id, doc.stockLines ?? [], session);
          return { expense: toExpense(doc.toObject()), created: true };
        });
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
        const first = await Expenses.findOne({ businessId: bid, idempotencyKey }).lean();
        if (!first) throw err;
        return { expense: toExpense(first), created: false };
      }
    },

    async get(businessId, id) {
      const doc = await Expenses.findOne(one(businessId, id)).lean();
      return doc ? toExpense(doc) : null;
    },

    async save(businessId, id, fields) {
      return mongoose.connection.transaction(async (session) => {
        const doc = await Expenses.findOneAndUpdate(
          one(businessId, id),
          { $set: toDoc(fields) },
          { returnDocument: 'after', lean: true, runValidators: true, session },
        );
        if (!doc) return null;
        await restock(doc.businessId, doc._id, doc.stockLines ?? [], session);
        return toExpense(doc);
      });
    },

    async remove(businessId, id) {
      return mongoose.connection.transaction(async (session) => {
        const doc = await Expenses.findOneAndDelete(one(businessId, id), { session, lean: true });
        if (!doc) return false;
        // What the purchase put in goes out again.
        await restock(doc.businessId, doc._id, [], session);
        return true;
      });
    },

    async between(businessId, from, to) {
      const docs = await Expenses.find({
        businessId: new Types.ObjectId(businessId),
        date: { $gte: from, $lte: to },
      })
        .sort({ date: -1, _id: -1 })
        .lean();
      return docs.map(toExpense);
    },

    async vendors(businessId) {
      return Expenses.aggregate<ExpenseVendor>([
        { $match: { businessId: new Types.ObjectId(businessId), vendor: { $ne: null } } },
        { $sort: { updatedAt: -1, _id: -1 } },
        {
          $group: {
            _id: { $toLower: '$vendor' },
            name: { $first: '$vendor' },
            category: { $first: '$category' },
            ownCategory: { $first: '$ownCategory' },
            last: { $first: '$updatedAt' },
            lastId: { $first: '$_id' },
          },
        },
        // The ID decides between two saved in the same millisecond.
        { $sort: { last: -1, lastId: -1 } },
        { $limit: VENDORS_MAX },
        { $project: { _id: 0, name: 1, category: 1, ownCategory: 1 } },
      ]);
    },

    async ownCategories(businessId) {
      const names = await Expenses.distinct('ownCategory', {
        businessId: new Types.ObjectId(businessId),
        ownCategory: { $ne: null },
      });
      return names.filter((n) => n !== null).sort((a, b) => a.localeCompare(b));
    },
  };
}
