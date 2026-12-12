import type { BusinessRecord } from '../data/accounts.js';
import type { DraftFields, LineFields, PartyCustomer } from '../data/invoices.js';
import type { CustomerRecord } from '../data/masters.js';
import { docTypeFor, invoiceTotals, InvoiceMathsError, lineAmounts, supplyFor } from './invoice.js';

/** A draft as the owner (or the Ledger agent, D21) gives it: no amounts, which are worked out here. */
export type DraftInput = {
  customerId: string | null;
  dueDate: string;
  notes: string | null;
  lines: LineFields[];
};

/** A line that cannot be worked out, by its path in the input. */
export type DraftProblem = { path: string; message: string };

export const snapshot = (c: CustomerRecord): PartyCustomer => ({
  name: c.name,
  gstin: c.gstin,
  stateCode: c.stateCode,
  address: c.address,
});

/**
 * Works out every line and the totals with the business's current GST type and the place of supply
 * (the customer's state, or the shop's own for a walk-in sale). Tax is never taken from the client.
 */
export function buildDraft(
  business: BusinessRecord,
  input: DraftInput,
  customer: CustomerRecord | null,
): DraftFields | DraftProblem[] {
  const placeOfSupply = customer?.stateCode ?? business.stateCode;
  const supply = supplyFor(business.gstType, business.stateCode, placeOfSupply);
  const errors: DraftProblem[] = [];
  const lines = input.lines.flatMap((line, i) => {
    try {
      return [{ ...line, ...lineAmounts(line, supply) }];
    } catch (err) {
      if (!(err instanceof InvoiceMathsError)) throw err;
      errors.push(
        err.code === 'discount_too_large'
          ? { path: `lines.${i}.discount`, message: 'The discount is more than the line' }
          : { path: `lines.${i}.qty`, message: 'This line comes to more than Rs 100 crore' },
      );
      return [];
    }
  });
  if (errors.length > 0) return errors;
  return {
    docType: docTypeFor(business.gstType),
    dueDate: input.dueDate,
    customerId: customer?.id ?? null,
    customer: customer ? snapshot(customer) : null,
    placeOfSupply,
    interState: supply.interState,
    lines,
    totals: invoiceTotals(lines),
    notes: input.notes,
  };
}
