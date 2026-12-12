import type { ExpenseTotals } from './expenses.js';
import { addDays } from './invoice.js';

// The monthly summary and the top sellers (F7, FR-9.3, D33): whole paise and thousandths in, the same out.

export type MonthSales = {
  billCount: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
};

export type MonthFigures = {
  sales: MonthSales & { gstPaise: number };
  expenses: ExpenseTotals & {
    /** What the profit takes off: the expenses without their GST, or with it when the GST is a cost. */
    countedPaise: number;
  };
  /** The shop charged no GST that month, so it cannot claim back the GST it paid. */
  gstIsCost: boolean;
  profitPaise: number;
};

/** Profit = sales - expenses, both before GST (FR-7.1). For a shop that charges no GST, the GST it paid is a cost. */
export function monthFigures(sales: MonthSales, expenses: ExpenseTotals, chargesGst: boolean): MonthFigures {
  const countedPaise = chargesGst ? expenses.totalPaise - expenses.gstPaise : expenses.totalPaise;
  return {
    sales: { ...sales, gstPaise: sales.cgstPaise + sales.sgstPaise + sales.igstPaise },
    expenses: { ...expenses, countedPaise },
    gstIsCost: !chargesGst,
    profitPaise: sales.taxablePaise - countedPaise,
  };
}

/** Nothing sold and nothing spent: there is nothing to explain. */
export const isEmptyMonth = (f: MonthFigures): boolean => f.sales.billCount === 0 && f.expenses.categories.length === 0;

/** "2026-01" → "2025-12". */
export const monthBefore = (month: string): string =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);

const monthAfter = (month: string): string =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7);

/** The first and last day of a shop's month. It is named after the month its first day is in (D34). */
export type Period = { month: string; from: string; to: string };

export function periodOf(month: string, startDay: number): Period {
  const day = String(startDay).padStart(2, '0');
  return { month, from: `${month}-${day}`, to: addDays(`${monthAfter(month)}-${day}`, -1) };
}

/** The shop's month a day (YYYY-MM-DD) is in. */
export const monthOfDay = (day: string, startDay: number): string =>
  Number(day.slice(8)) < startDay ? monthBefore(day.slice(0, 7)) : day.slice(0, 7);

/** The Monday of the week a day (YYYY-MM-DD) is in. */
export function mondayOf(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

export type SoldItem<U extends string = string> = {
  name: string;
  unit: U;
  /** Thousandths of the unit. */
  qty: number;
  /** Before GST, after discounts. */
  revenuePaise: number;
};

export const TOP_SELLERS = 5;

/** The items sold most, by quantity and by money. */
export function topSellers<U extends string>(
  sold: readonly SoldItem<U>[],
): { byQuantity: SoldItem<U>[]; byRevenue: SoldItem<U>[] } {
  const top = (first: 'qty' | 'revenuePaise', then: 'qty' | 'revenuePaise') =>
    [...sold]
      .sort((a, b) => b[first] - a[first] || b[then] - a[then] || a.name.localeCompare(b.name))
      .slice(0, TOP_SELLERS);
  return { byQuantity: top('qty', 'revenuePaise'), byRevenue: top('revenuePaise', 'qty') };
}
