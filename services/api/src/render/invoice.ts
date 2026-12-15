import { PLAIN_STYLE, type Address, type BillStyle } from '../data/accounts.js';
import type { InvoiceLine, InvoiceRecord } from '../data/invoices.js';
import { indiaDate } from '../domain/invoice.js';
import { fontFaces, FONT_STACKS } from './fonts.js';
import { indianDate, percent, quantity, rupees } from './format.js';
import { STATE_NAMES, UNIT_NAMES, type Lang } from './names.js';
import { t } from './strings.js';

/**
 * The one invoice template (D14): the customer's page and the PDF are both made from it, so they never
 * disagree. Fields follow docs/gst-invoice-fields.md (Rule 46 tax invoice, Rule 49 bill of supply).
 * Every value from the database goes through `esc`.
 */

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (text: string): string => text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

/** An issued, part-paid, paid or cancelled bill: these fields are always set. */
export type PrintableInvoice = InvoiceRecord & {
  number: string;
  invoiceDate: string;
  seller: NonNullable<InvoiceRecord['seller']>;
};

export function isPrintable(invoice: InvoiceRecord): invoice is PrintableInvoice {
  return invoice.status !== 'draft' && !!invoice.number && !!invoice.invoiceDate && !!invoice.seller;
}

export type RenderMode =
  /** The customer's page: fonts from /assets/, a PDF button; no scripts. */
  | { kind: 'page'; pdfUrl: string }
  /** The PDF: fonts embedded, no network. */
  | { kind: 'pdf' }
  /** A page in the shop's own copy of its data (D36): nothing to load, so the computer's fonts. */
  | { kind: 'copy' };

const addressLines = (a: Address): string[] =>
  [a.line1, a.line2 ?? '', `${a.city} - ${a.pincode}`].filter((l) => l.trim() !== '').map(esc);

const stateText = (lang: Lang, code: keyof typeof STATE_NAMES): string => `${esc(STATE_NAMES[code][lang])} (${code})`;

/** Columns only some bills need (D28): a kirana bill rarely has codes or discounts, and without GST the value is the amount. */
type Columns = { taxed: boolean; codes: boolean; discounts: boolean };

function lineRow(lang: Lang, line: InvoiceLine, i: number, { taxed, codes, discounts }: Columns): string {
  const discount = line.discountPaise > 0 ? rupees(line.discountPaise) : '';
  return `<tr>
<td>${i + 1}</td>
<td>${esc(line.name)}</td>${codes ? `
<td>${esc(line.hsnSac ?? '')}</td>` : ''}
<td class="num">${quantity(line.qty)} ${esc(UNIT_NAMES[line.unit][lang])}</td>
<td class="num">${rupees(line.ratePaise)}</td>${discounts ? `\n<td class="num">${discount}</td>` : ''}${
    taxed ? `\n<td class="num">${rupees(line.taxablePaise)}</td><td class="num">${percent(line.gstRate)}</td>` : ''
  }
<td class="num">${rupees(line.totalPaise)}</td>
</tr>`;
}

export const STYLE = `
*{box-sizing:border-box}
body{margin:0;font-family:${FONT_STACKS.sans};color:#1a1a1a;font-size:12px;line-height:1.45;background:#fff}
.sheet{max-width:820px;margin:0 auto;padding:24px}
h1{font-size:18px;margin:0 0 4px}
.muted{color:#555}
.top{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;border-bottom:2px solid #1a1a1a;padding-bottom:12px}
.meta{text-align:right}
.parties{display:flex;gap:24px;flex-wrap:wrap;margin:16px 0}
.parties>div{flex:1 1 240px}
.label{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#555;margin-bottom:2px}
.lines{overflow-x:auto}
table{width:100%;border-collapse:collapse}
th,td{border-bottom:1px solid #ddd;padding:6px 4px;text-align:left;vertical-align:top}
th{font-size:11px;background:#f3f3f3}
.num{text-align:right;white-space:nowrap}
.totals{margin-left:auto;margin-top:12px;max-width:340px}
.totals td{border:none;padding:3px 4px}
.grand td{font-weight:700;font-size:14px;border-top:2px solid #1a1a1a}
.paid{margin-top:12px;padding:0 10px;display:flex;justify-content:space-between;font-size:14px}
.due{margin-top:12px;padding:10px;border:1px solid #1a1a1a;display:flex;justify-content:space-between;font-size:14px;font-weight:700}
.banner{background:#b3261e;color:#fff;padding:10px 12px;font-weight:700;margin-bottom:16px}
.stamp{position:fixed;top:40%;left:0;right:0;text-align:center;font-size:64px;font-weight:700;color:rgba(179,38,30,.25);transform:rotate(-20deg);pointer-events:none}
.foot{margin-top:24px;display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}
.sign{text-align:right;min-width:200px}
.button{display:inline-block;margin:16px 0 0;padding:10px 16px;background:#1a1a1a;color:#fff;text-decoration:none;font-weight:700;border-radius:4px}
@page{size:A4;margin:12mm}
@media print{.sheet{padding:0;max-width:none}.button{display:none}}
`;

/** The shop's colour (D38): each is dark enough to read on white, and white on it. */
const COLORS: Record<BillStyle['color'], string> = {
  black: '#1a1a1a',
  blue: '#1d4e89',
  green: '#1b6b3a',
  maroon: '#8a1c2b',
};

/** What the shop's chosen look adds to STYLE (D38). Only fixed values go in; the owner's heading is text on the page. */
function lookCss({ layout, color, font }: BillStyle): string {
  const c = COLORS[color];
  const base = `body{font-family:${FONT_STACKS[font]}}
.heading{font-weight:700;color:${c}}
h1{color:${c}}
.top,.grand td{border-color:${c}}
.button{background:${c}}`;
  // The shop across the full width, then the bill's own details under it.
  const wide = `
.top{display:block}
.shop{text-align:center}
.shop h1{font-size:30px;line-height:1.25}
.meta{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 16px;text-align:left;margin-top:10px}
.meta h1{flex:1 0 100%;text-align:center;margin:0}`;
  switch (layout) {
    case 'plain':
      return base;
    case 'letterhead':
      return `${base}${wide}
.meta{border-top:2px solid ${c};padding-top:8px}
.top{border-bottom-width:1px}
th{background:none;border-bottom:2px solid ${c};color:${c}}`;
    case 'bill_book':
      return `${base}${wide}
.sheet{border:2px solid ${c}}
.shop{background:${c};color:#fff;padding:12px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.shop h1,.shop .heading,.shop .muted{color:#fff}
th,td{border:1px solid ${c};padding:6px}
th{background:none;color:${c}}
.totals td{border:1px solid ${c};padding:5px 6px}
.due{border-color:${c}}
@media print{.sheet{padding:12px}}`;
  }
}

/** The whole HTML document of a bill in one language. */
export function renderInvoice(invoice: PrintableInvoice, lang: Lang, mode: RenderMode): string {
  const taxed = invoice.docType === 'tax_invoice';
  const { seller, customer, totals } = invoice;
  const style = seller.style ?? PLAIN_STYLE;
  const cancelled = invoice.status === 'cancelled';
  const title = t(lang, taxed ? 'taxInvoice' : seller.gstType === 'composition' ? 'billOfSupply' : 'bill');
  const columns: Columns = {
    taxed,
    codes: invoice.lines.some((l) => l.hsnSac !== null),
    discounts: invoice.lines.some((l) => l.discountPaise > 0),
  };
  const paid = cancelled ? 0 : invoice.paidPaise;
  const amountDue = cancelled ? 0 : totals.totalPaise - paid;

  const sellerBlock = [
    style.heading ? `<div class="heading">${esc(style.heading)}</div>` : '',
    `<h1>${esc(seller.name)}</h1>`,
    ...addressLines(seller.address).map((l) => `<div>${l}</div>`),
    `<div>${t(lang, 'state')}: ${stateText(lang, seller.stateCode)}</div>`,
    seller.phone ? `<div>${esc(t(lang, 'phone'))}: ${esc(seller.phone)}</div>` : '',
    seller.gstin ? `<div>GSTIN: ${esc(seller.gstin)}</div>` : '',
    seller.line ? `<div>${esc(seller.line)}</div>` : '',
    seller.gstType === 'composition' ? `<div class="muted">${esc(t(lang, 'composition'))}</div>` : '',
  ].join('\n');

  const buyerBlock = customer
    ? [
        `<div><strong>${esc(customer.name)}</strong></div>`,
        ...(customer.address ? addressLines(customer.address).map((l) => `<div>${l}</div>`) : []),
        `<div>${t(lang, 'state')}: ${stateText(lang, customer.stateCode)}</div>`,
        customer.gstin ? `<div>GSTIN: ${esc(customer.gstin)}</div>` : '',
      ].join('\n')
    : `<div>${esc(t(lang, 'walkIn'))}</div>`;

  const taxRows = taxed
    ? invoice.interState
      ? `<tr><td>IGST</td><td class="num">${rupees(totals.igstPaise)}</td></tr>`
      : `<tr><td>CGST</td><td class="num">${rupees(totals.cgstPaise)}</td></tr>
<tr><td>SGST/UTGST</td><td class="num">${rupees(totals.sgstPaise)}</td></tr>`
    : '';
  const roundRow =
    totals.roundOffPaise !== 0
      ? `<tr><td>${esc(t(lang, 'roundOff'))}</td><td class="num">${rupees(totals.roundOffPaise)}</td></tr>`
      : '';

  const fonts = mode.kind === 'copy' ? '' : fontFaces(mode.kind === 'page' ? 'linked' : 'embedded', style.font);
  const cancelledDate = invoice.cancelledAt ? indianDate(indiaDate(invoice.cancelledAt)) : '';

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${esc(t(lang, 'pageTitle', { number: invoice.number, shop: seller.name }))}</title>
<style>${fonts}\n${STYLE}${lookCss(style)}</style>
</head>
<body>
${cancelled && mode.kind === 'pdf' ? `<div class="stamp">${esc(t(lang, 'cancelledStamp'))}</div>` : ''}
<div class="sheet">
${cancelled ? `<div class="banner">${esc(t(lang, 'cancelledBanner', { date: cancelledDate }))}</div>` : ''}
<div class="top">
<div class="shop">${sellerBlock}</div>
<div class="meta">
<h1>${esc(title)}</h1>
<div>${esc(t(lang, 'invoiceNo'))}: <strong>${esc(invoice.number)}</strong></div>
<div>${esc(t(lang, 'invoiceDate'))}: ${indianDate(invoice.invoiceDate)}</div>
<div>${esc(t(lang, 'dueDate'))}: ${indianDate(invoice.dueDate)}</div>
${taxed ? `<div>${esc(t(lang, 'placeOfSupply'))}: ${stateText(lang, invoice.placeOfSupply)}</div>` : ''}
${taxed ? `<div>${esc(t(lang, 'reverseCharge'))}</div>` : ''}
</div>
</div>
<div class="parties">
<div><div class="label">${esc(t(lang, 'billTo'))}</div>${buyerBlock}</div>
</div>
<div class="lines">
<table>
<thead><tr>
<th>#</th><th>${esc(t(lang, 'colItem'))}</th>${columns.codes ? `<th>${esc(t(lang, 'colHsn'))}</th>` : ''}
<th class="num">${esc(t(lang, 'colQty'))}</th><th class="num">${esc(t(lang, 'colRate'))}</th>
${columns.discounts ? `<th class="num">${esc(t(lang, 'colDiscount'))}</th>` : ''}
${taxed ? `<th class="num">${esc(t(lang, 'colTaxable'))}</th><th class="num">${esc(t(lang, 'colGst'))}</th>` : ''}
<th class="num">${esc(t(lang, 'colAmount'))}</th>
</tr></thead>
<tbody>
${invoice.lines.map((l, i) => lineRow(lang, l, i, columns)).join('\n')}
</tbody>
</table>
</div>
<table class="totals">
${taxed ? `<tr><td>${esc(t(lang, 'taxableValue'))}</td><td class="num">${rupees(totals.taxablePaise)}</td></tr>` : ''}
${taxRows}
${roundRow}
<tr class="grand"><td>${esc(t(lang, 'total'))}</td><td class="num">${rupees(totals.totalPaise)}</td></tr>
</table>
${paid > 0 ? `<div class="paid"><span>${esc(t(lang, 'amountPaid'))}</span><span>${rupees(paid)}</span></div>` : ''}
<div class="due"><span>${esc(t(lang, 'amountDue'))}</span><span>${rupees(amountDue)}</span></div>
${invoice.notes ? `<p><span class="label">${esc(t(lang, 'note'))}:</span> ${esc(invoice.notes)}</p>` : ''}
<div class="foot">
<div class="muted">${esc(t(lang, 'computerGenerated'))}</div>
<div class="sign"><div>${esc(t(lang, 'forShop', { shop: seller.name }))}</div><div class="muted">${esc(t(lang, 'signatory'))}</div></div>
</div>
${mode.kind === 'page' ? `<a class="button" href="${esc(mode.pdfUrl)}">${esc(t(lang, 'downloadPdf'))}</a>` : ''}
</div>
</body>
</html>`;
}

/** A short page in the customer's language: link not found, too many requests, or PDF being made. */
export function renderMessage(
  lang: Lang,
  message: string,
  options: { refreshSeconds?: number; backUrl?: string } = {},
): string {
  const refresh = options.refreshSeconds ? `<meta http-equiv="refresh" content="${options.refreshSeconds}">` : '';
  const back = options.backUrl
    ? `<p><a class="button" href="${esc(options.backUrl)}">${esc(t(lang, 'backToBill'))}</a></p>`
    : '';
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
${refresh}
<title>InvoicePal</title>
<style>${fontFaces('linked')}\n${STYLE}</style>
</head>
<body><div class="sheet"><p>${esc(message)}</p>${back}</div></body>
</html>`;
}
