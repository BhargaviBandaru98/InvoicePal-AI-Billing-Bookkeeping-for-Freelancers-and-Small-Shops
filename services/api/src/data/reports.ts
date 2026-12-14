import { createHash } from 'node:crypto';
import mongoose, { Schema, Types } from 'mongoose';
import { expenseTotals } from '../domain/expenses.js';
import {
  isEmptyMonth,
  monthBefore,
  monthFigures,
  periodOf,
  type MonthFigures,
  type MonthSales,
  type Period,
  type SoldItem,
} from '../domain/reports.js';
import { LANGUAGES, type BusinessRecord, type Language } from './accounts.js';
import type { ExpenseStore } from './expenses.js';
import { InvoiceModel } from './invoices.js';
import type { Unit } from './masters.js';

/** The short text about a month; `key` names the figures it was written for, so an old text is never shown. */
export type Explanation = { key: string; state: 'writing' | 'ready' | 'failed'; text: string | null; startedAt: Date };

/** What the reports read (F7, FR-9.3, D33): every method takes the business ID first and every query filters by it. */
export interface ReportStore {
  /** Bills dated from one day to another, both included, and not cancelled. taxed is null when there are none. */
  sales(businessId: string, from: string, to: string): Promise<MonthSales & { taxed: boolean | null }>;
  /** What was sold from one day to another, both included, on bills not cancelled. */
  soldItems(businessId: string, from: string, to: string): Promise<SoldItem<Unit>[]>;
  explanation(businessId: string, month: string, language: Language): Promise<Explanation | null>;
  saveExplanation(businessId: string, month: string, language: Language, explanation: Explanation): Promise<void>;
}

type MonthlySummaryDoc = Explanation & { businessId: Types.ObjectId; month: string; language: Language };

const monthlySummarySchema = new Schema<MonthlySummaryDoc>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true },
    month: { type: String, required: true },
    language: { type: String, enum: LANGUAGES, required: true },
    key: { type: String, required: true },
    state: { type: String, enum: ['writing', 'ready', 'failed'], required: true },
    text: { type: String, default: null },
    startedAt: { type: Date, required: true },
  },
  { timestamps: true },
);
monthlySummarySchema.index({ businessId: 1, month: 1, language: 1 }, { unique: true });

const MonthlySummaryModel: mongoose.Model<MonthlySummaryDoc> =
  (mongoose.models['MonthlySummary'] as mongoose.Model<MonthlySummaryDoc> | undefined) ??
  mongoose.model<MonthlySummaryDoc>('MonthlySummary', monthlySummarySchema);

const SOLD = { $in: ['issued', 'partially_paid', 'paid'] };

export function createMongoReportStore(): ReportStore {
  return {
    async sales(businessId, from, to) {
      const [row] = await InvoiceModel.aggregate<MonthSales & { taxed: boolean }>([
        {
          $match: {
            businessId: new Types.ObjectId(businessId),
            status: SOLD,
            invoiceDate: { $gte: from, $lte: to },
          },
        },
        {
          $group: {
            _id: null,
            billCount: { $sum: 1 },
            taxablePaise: { $sum: '$totals.taxablePaise' },
            cgstPaise: { $sum: '$totals.cgstPaise' },
            sgstPaise: { $sum: '$totals.sgstPaise' },
            igstPaise: { $sum: '$totals.igstPaise' },
            taxed: { $max: { $eq: ['$docType', 'tax_invoice'] } },
          },
        },
        { $project: { _id: 0 } },
      ]);
      return row ?? { billCount: 0, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, taxed: null };
    },

    async soldItems(businessId, from, to) {
      return InvoiceModel.aggregate<SoldItem<Unit>>([
        { $match: { businessId: new Types.ObjectId(businessId), status: SOLD, invoiceDate: { $gte: from, $lte: to } } },
        { $sort: { invoiceDate: 1, _id: 1 } },
        { $unwind: '$lines' },
        {
          // A line typed by hand has no item: the same name in any capitals is the same thing.
          $group: {
            _id: { item: { $ifNull: ['$lines.itemId', { $toLower: '$lines.name' }] }, unit: '$lines.unit' },
            name: { $last: '$lines.name' },
            qty: { $sum: '$lines.qty' },
            revenuePaise: { $sum: '$lines.taxablePaise' },
          },
        },
        { $project: { _id: 0, name: 1, unit: '$_id.unit', qty: 1, revenuePaise: 1 } },
      ]);
    },

    async explanation(businessId, month, language) {
      const doc = await MonthlySummaryModel.findOne({ businessId: new Types.ObjectId(businessId), month, language }).lean();
      return doc ? { key: doc.key, state: doc.state, text: doc.text, startedAt: doc.startedAt } : null;
    },

    async saveExplanation(businessId, month, language, explanation) {
      await MonthlySummaryModel.updateOne(
        { businessId: new Types.ObjectId(businessId), month, language },
        { $set: explanation },
        { upsert: true, runValidators: true },
      );
    },
  };
}

export type ReportSources = { reports: ReportStore; expenses: Pick<ExpenseStore, 'between'> };

/** The figures of a shop's month, always worked out from the bills and expenses as they are now. */
export async function readMonth(deps: ReportSources, business: BusinessRecord, { from, to }: Period): Promise<MonthFigures> {
  const [{ taxed, ...sales }, expenses] = await Promise.all([
    deps.reports.sales(business.id, from, to),
    deps.expenses.between(business.id, from, to),
  ]);
  return monthFigures(sales, expenseTotals(expenses), taxed ?? business.gstType === 'regular');
}

/** What a text is about: the month, and the one before it when the month is over and there is something to compare. */
export type Explained = {
  period: Period;
  over: boolean;
  figures: MonthFigures;
  before: { period: Period; figures: MonthFigures } | null;
};

export async function readExplained(
  deps: ReportSources,
  business: BusinessRecord,
  month: string,
  today: string,
): Promise<Explained> {
  const period = periodOf(month, business.monthStartDay);
  const earlier = periodOf(monthBefore(month), business.monthStartDay);
  const over = period.to < today;
  const [figures, before] = await Promise.all([
    readMonth(deps, business, period),
    over ? readMonth(deps, business, earlier) : null,
  ]);
  return { period, over, figures, before: before && !isEmptyMonth(before) ? { period: earlier, figures: before } : null };
}

/** A short name for a set of figures: any change in them gives another one. */
export const figuresKey = (...values: unknown[]): string =>
  createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 16);
