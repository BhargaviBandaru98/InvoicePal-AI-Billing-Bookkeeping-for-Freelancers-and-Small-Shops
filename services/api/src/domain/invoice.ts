/**
 * Invoice maths (FR-2.1, FR-2.3, FR-2.4, FR-2.6). Pure code: integers only, no floats.
 *
 * Units: money in paise, quantity in thousandths of a unit, GST rate and percent discounts in
 * hundredths of a percent (D12). Intermediate products use BigInt, so nothing overflows.
 */
import type { GstType } from './gst.js';

/** The largest amount one line may come to before discount: ₹100 crore. */
export const LINE_MAX_PAISE = 10_000_000_000;
export const MAX_LINES = 100;
/** Days from the invoice date to the due date when the owner does not pick one. */
export const DEFAULT_DUE_DAYS = 7;

/** kind amount: value in paise; kind percent: value in hundredths of a percent (500 = 5%). */
export type Discount = { kind: 'amount' | 'percent'; value: number };

export type LineInput = {
  qty: number;
  ratePaise: number;
  rateIncludesTax: boolean;
  gstRate: number;
  discount: Discount | null;
};

export type LineAmounts = {
  /** qty × rate, before discount. */
  grossPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  /** taxable + tax. */
  totalPaise: number;
};

export type Totals = {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  /** Sum before round-off. */
  subtotalPaise: number;
  /** Between -49 and +50: what rounding to the rupee added. */
  roundOffPaise: number;
  /** Rounded to the rupee. */
  totalPaise: number;
};

export type DocType = 'tax_invoice' | 'bill_of_supply';

export type Supply = {
  /** Only a regular GST business charges GST (FR-2.1). */
  chargesGst: boolean;
  /** Place of supply in another state than the business: IGST instead of CGST + SGST (FR-2.4). */
  interState: boolean;
};

export class InvoiceMathsError extends Error {
  constructor(readonly code: 'line_too_large' | 'discount_too_large') {
    super(code);
  }
}

/** Tax invoice for a regular GST business; bill of supply for composition or unregistered (FR-2.1). */
export function docTypeFor(gstType: GstType): DocType {
  return gstType === 'regular' ? 'tax_invoice' : 'bill_of_supply';
}

export function supplyFor(gstType: GstType, businessState: string, placeOfSupply: string): Supply {
  return {
    chargesGst: gstType === 'regular',
    interState: businessState !== placeOfSupply,
  };
}

/** a / b rounded to the nearest whole number, halves away from zero. a >= 0, b > 0. */
function roundDiv(a: bigint, b: bigint): bigint {
  return (2n * a + b) / (2n * b);
}

export function lineAmounts(line: LineInput, supply: Supply): LineAmounts {
  const gross = roundDiv(BigInt(line.qty) * BigInt(line.ratePaise), 1000n);
  if (gross > BigInt(LINE_MAX_PAISE)) throw new InvoiceMathsError('line_too_large');

  let discount = 0n;
  if (line.discount?.kind === 'amount') discount = BigInt(line.discount.value);
  if (line.discount?.kind === 'percent') discount = roundDiv(gross * BigInt(line.discount.value), 10_000n);
  if (discount > gross) throw new InvoiceMathsError('discount_too_large');
  const net = gross - discount;

  const rate = BigInt(supply.chargesGst ? line.gstRate : 0);
  // A price that includes GST is split into taxable value and tax; otherwise the price is the taxable value.
  const taxable = supply.chargesGst && line.rateIncludesTax ? roundDiv(net * 10_000n, 10_000n + rate) : net;

  let cgst = 0n;
  let sgst = 0n;
  let igst = 0n;
  if (supply.interState) {
    igst = roundDiv(taxable * rate, 10_000n);
  } else {
    // CGST and SGST are each charged at half the rate and rounded per line (FR-2.6), so they are always equal.
    cgst = roundDiv(taxable * rate, 20_000n);
    sgst = cgst;
  }

  return {
    grossPaise: Number(gross),
    discountPaise: Number(discount),
    taxablePaise: Number(taxable),
    cgstPaise: Number(cgst),
    sgstPaise: Number(sgst),
    igstPaise: Number(igst),
    totalPaise: Number(taxable + cgst + sgst + igst),
  };
}

/** Adds up the lines and rounds the total to the rupee with a visible round-off (FR-2.6). */
export function invoiceTotals(lines: readonly LineAmounts[]): Totals {
  const sum = (pick: (l: LineAmounts) => number) => lines.reduce((s, l) => s + pick(l), 0);
  const taxablePaise = sum((l) => l.taxablePaise);
  const cgstPaise = sum((l) => l.cgstPaise);
  const sgstPaise = sum((l) => l.sgstPaise);
  const igstPaise = sum((l) => l.igstPaise);
  const subtotalPaise = taxablePaise + cgstPaise + sgstPaise + igstPaise;
  const totalPaise = Math.floor((subtotalPaise + 50) / 100) * 100;
  return {
    taxablePaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    subtotalPaise,
    roundOffPaise: totalPaise - subtotalPaise,
    totalPaise,
  };
}

/** Today's date in India (IST, UTC+5:30, no daylight saving) as YYYY-MM-DD. */
export function indiaDate(now: Date): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** A YYYY-MM-DD date plus whole days. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Financial year (April to March) of a YYYY-MM-DD date, as "2026-27". */
export function financialYear(date: string): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export const INVOICE_NUMBER_MAX = 16;

/**
 * Invoice number such as INV/2026-27/0001 (FR-2.3: unique per financial year, at most 16 characters).
 * When a long prefix and a five-digit count would pass 16, the year is written short (INV/2627/12345).
 */
export function invoiceNumber(prefix: string, fy: string, seq: number): string {
  const full = `${prefix}/${fy}/${String(seq).padStart(4, '0')}`;
  if (full.length <= INVOICE_NUMBER_MAX) return full;
  const short = `${prefix}/${fy.slice(2, 4)}${fy.slice(5, 7)}/${seq}`;
  if (short.length <= INVOICE_NUMBER_MAX) return short;
  throw new Error('invoice number would pass 16 characters');
}

/** Rule 46(e): from this taxable value, a tax invoice to a buyer without a GSTIN names the buyer and address. */
export const UNREGISTERED_ADDRESS_FROM_PAISE = 5_000_000;

/**
 * True when Rule 46(e) needs the buyer's name and address and the bill does not have them: a tax invoice
 * of ₹50,000 or more taxable value to a walk-in buyer, or to a customer with no GSTIN and no address.
 */
export function missingBuyerAddress(
  docType: DocType,
  taxablePaise: number,
  customer: { gstin: string | null; address: unknown } | null,
): boolean {
  if (docType !== 'tax_invoice' || taxablePaise < UNREGISTERED_ADDRESS_FROM_PAISE) return false;
  if (customer?.gstin) return false;
  return !customer?.address;
}
