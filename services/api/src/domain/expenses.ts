/** FR-6.2. The owner's own category is a name on an expense of category other (D27). */
export const EXPENSE_CATEGORIES = [
  'stock_purchase',
  'rent',
  'utilities',
  'salaries',
  'transport',
  'supplies',
  'repairs',
  'other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export type CategoryChoice = { category: ExpenseCategory; ownCategory: string | null };
export type CategoryTotal = CategoryChoice & { amountPaise: number; count: number };
export type ExpenseTotals = { totalPaise: number; gstPaise: number; categories: CategoryTotal[] };

/** The total, the GST in it and the sum of each category, the largest first. */
export function expenseTotals(
  expenses: readonly (CategoryChoice & { amountPaise: number; gstPaise: number })[],
): ExpenseTotals {
  const categories = new Map<string, CategoryTotal>();
  let totalPaise = 0;
  let gstPaise = 0;
  for (const { category, ownCategory, amountPaise, gstPaise: gst } of expenses) {
    totalPaise += amountPaise;
    gstPaise += gst;
    const key = `${category}:${ownCategory ?? ''}`;
    const sum = categories.get(key) ?? { category, ownCategory, amountPaise: 0, count: 0 };
    categories.set(key, { ...sum, amountPaise: sum.amountPaise + amountPaise, count: sum.count + 1 });
  }
  return {
    totalPaise,
    gstPaise,
    categories: [...categories.values()].sort((a, b) => b.amountPaise - a.amountPaise),
  };
}

/** One spelling per own category: a name the shop already uses, in any capitals, keeps its first spelling (D27). */
export const sameSpelling = (name: string, used: readonly string[]): string =>
  used.find((u) => u.toLowerCase() === name.toLowerCase()) ?? name;
