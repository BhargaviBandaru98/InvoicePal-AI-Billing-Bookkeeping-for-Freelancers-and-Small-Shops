import type { Address, BusinessRecord } from '../data/accounts.js';
import type { ExpenseRecord } from '../data/expenses.js';
import type { InvoiceRecord } from '../data/invoices.js';
import type { LedgerEntryRecord } from '../data/ledger.js';
import type { CustomerRecord, ItemRecord } from '../data/masters.js';
import { csv, money, type Cell } from './csv.js';
import { quantity } from './format.js';

// The spreadsheets of the shop's own copy of its data (D36). Their headings are in English only: they are for the CA
// and for other software.

const address = (a: Address | null): string =>
  a ? [a.line1, a.line2, `${a.city} - ${a.pincode}`].filter(Boolean).join(', ') : '';
const qty = (thousandths: number): Cell => ({ number: quantity(thousandths) });
const rate = (hundredths: number): Cell => ({ number: quantity(hundredths * 10) });
const yesNo = (value: boolean) => (value ? 'yes' : 'no');

export const shopCsv = (b: BusinessRecord): string =>
  csv([
    ['Shop', b.name],
    ['Address', address(b.address)],
    ['State code', b.stateCode],
    ['GST type', b.gstType],
    ['GSTIN', b.gstin ?? ''],
    ['Phone on bills', b.billPhone ?? ''],
    ['Extra line on bills', b.billLine ?? ''],
    ['Heading on bills', b.billStyle.heading ?? ''],
    ['Bill number prefix', b.invoicePrefix],
  ]);

export const customersCsv = (customers: readonly CustomerRecord[]): string =>
  csv([
    ['Name', 'WhatsApp', 'GSTIN', 'State code', 'Address', 'Language', 'Owes', 'Archived'],
    ...customers.map((c) => [
      c.name,
      c.whatsapp ?? '',
      c.gstin ?? '',
      c.stateCode,
      address(c.address),
      c.language,
      money(c.balancePaise),
      yesNo(c.archived),
    ]),
  ]);

export const itemsCsv = (items: readonly ItemRecord[]): string =>
  csv([
    ['Name', 'Other names', 'HSN/SAC', 'Unit', 'Rate', 'Rate includes GST', 'GST %', 'Stock', 'Low stock at', 'Archived'],
    ...items.map((i) => [
      i.name,
      i.aliases.join('; '),
      i.hsnSac ?? '',
      i.unit,
      money(i.ratePaise),
      yesNo(i.rateIncludesTax),
      rate(i.gstRate),
      i.trackStock ? qty(i.stockQty) : '',
      i.lowStockAt === null ? '' : qty(i.lowStockAt),
      yesNo(i.archived),
    ]),
  ]);

export const BILL_HEADINGS: Cell[] = [
  'Bill number',
  'Date',
  'Due date',
  'Status',
  'Document',
  'Customer',
  'Customer GSTIN',
  'Place of supply',
  'Taxable value',
  'CGST',
  'SGST/UTGST',
  'IGST',
  'Round off',
  'Total',
  'Paid',
  'Cancel reason',
  'Note',
];
export const billRow = (b: InvoiceRecord): Cell[] => [
  b.number ?? '',
  b.invoiceDate ?? '',
  b.dueDate,
  b.status,
  b.docType,
  b.customer?.name ?? '',
  b.customer?.gstin ?? '',
  b.placeOfSupply,
  money(b.totals.taxablePaise),
  money(b.totals.cgstPaise),
  money(b.totals.sgstPaise),
  money(b.totals.igstPaise),
  money(b.totals.roundOffPaise),
  money(b.totals.totalPaise),
  money(b.paidPaise),
  b.cancelReason ?? '',
  b.notes ?? '',
];

export const LINE_HEADINGS: Cell[] = [
  'Bill number',
  'Item',
  'HSN/SAC',
  'Quantity',
  'Unit',
  'Rate',
  'Discount',
  'Taxable value',
  'GST %',
  'CGST',
  'SGST/UTGST',
  'IGST',
  'Amount',
];
export const lineRows = (b: InvoiceRecord): Cell[][] =>
  b.lines.map((l) => [
    b.number ?? '',
    l.name,
    l.hsnSac ?? '',
    qty(l.qty),
    l.unit,
    money(l.ratePaise),
    money(l.discountPaise),
    money(l.taxablePaise),
    rate(l.gstRate),
    money(l.cgstPaise),
    money(l.sgstPaise),
    money(l.igstPaise),
    money(l.totalPaise),
  ]);

/** Payments, adjustments and udhaar added by hand; the bills are in their own file. */
export const ledgerCsv = (entries: readonly LedgerEntryRecord[], customers: ReadonlyMap<string, string>): string =>
  csv([
    ['Date', 'Kind', 'Customer', 'Bill number', 'Amount', 'Paid by', 'Note', 'Voided', 'Void reason'],
    ...entries.map((e) => [
      e.date,
      e.kind,
      (e.customerId && customers.get(e.customerId)) || '',
      e.invoiceNumber ?? '',
      money(e.amountPaise),
      e.mode ?? '',
      e.note ?? '',
      yesNo(e.voided),
      e.voidReason ?? '',
    ]),
  ]);

/** `photos` has the name in the ZIP of each expense's purchase bill. */
export const expensesCsv = (expenses: readonly ExpenseRecord[], photos: ReadonlyMap<string, string>): string =>
  csv([
    ['Date', 'Vendor', 'Amount', 'GST in it', 'Category', 'Paid by', 'Note', 'Photo'],
    ...expenses.map((e) => [
      e.date,
      e.vendor ?? '',
      money(e.amountPaise),
      money(e.gstPaise),
      e.ownCategory ?? e.category,
      e.mode,
      e.note ?? '',
      photos.get(e.id) ?? '',
    ]),
  ]);
