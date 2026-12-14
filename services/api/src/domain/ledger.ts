/**
 * The udhaar ledger's maths (decision D15). Pure: the data layer reads a customer's whole ledger, calls
 * applyLedger and writes back what it returns, in one transaction.
 */

/** A bill or udhaar entry: what the customer owes. `order` breaks ties between entries of the same date. */
export type Debt = { id: string; date: string; order: number; amountPaise: number };

/** A payment or adjustment. `invoiceId` is set when it was recorded against that bill. */
export type Credit = { id: string; invoiceId: string | null; date: string; order: number; amountPaise: number };

export type Applied = {
  /** How much of each debt is paid, by debt ID; every debt is listed. */
  paid: Map<string, number>;
  /** Debts minus credits; negative when the customer has paid in advance. */
  balancePaise: number;
  /** Credit not used by any debt. Never more than zero while a debt is unpaid. */
  advancePaise: number;
  /** Date of the oldest debt not fully paid. */
  oldestUnpaidDate: string | null;
};

const byDate = (a: { date: string; order: number; id: string }, b: { date: string; order: number; id: string }) =>
  a.date.localeCompare(b.date) || a.order - b.order || a.id.localeCompare(b.id);

/**
 * Credits recorded against a bill pay that bill first. Everything else (general payments, adjustments,
 * and anything a bill could not take) pays the oldest unpaid debts in date order; what is left is advance.
 */
export function applyLedger(debts: Debt[], credits: Credit[]): Applied {
  const ordered = [...debts].sort(byDate);
  const paid = new Map(ordered.map((d) => [d.id, 0]));
  const amount = new Map(ordered.map((d) => [d.id, d.amountPaise]));
  let pool = 0;
  for (const credit of [...credits].sort(byDate)) {
    const bill = credit.invoiceId;
    if (bill !== null && paid.has(bill)) {
      const left = (amount.get(bill) ?? 0) - (paid.get(bill) ?? 0);
      const used = Math.min(left, credit.amountPaise);
      paid.set(bill, (paid.get(bill) ?? 0) + used);
      pool += credit.amountPaise - used;
    } else {
      pool += credit.amountPaise;
    }
  }
  for (const debt of ordered) {
    if (pool === 0) break;
    const left = debt.amountPaise - (paid.get(debt.id) ?? 0);
    const used = Math.min(left, pool);
    paid.set(debt.id, (paid.get(debt.id) ?? 0) + used);
    pool -= used;
  }
  const owed = debts.reduce((sum, d) => sum + d.amountPaise, 0);
  const received = credits.reduce((sum, c) => sum + c.amountPaise, 0);
  const oldest = ordered.find((d) => (paid.get(d.id) ?? 0) < d.amountPaise);
  return { paid, balancePaise: owed - received, advancePaise: pool, oldestUnpaidDate: oldest?.date ?? null };
}

/** An issued bill's status from what is paid on it: nothing → issued, part → partially_paid, all → paid. */
export function billStatus(totalPaise: number, paidPaise: number): 'issued' | 'partially_paid' | 'paid' {
  if (paidPaise <= 0) return 'issued';
  return paidPaise >= totalPaise ? 'paid' : 'partially_paid';
}
