import type { BusinessRecord, Language } from '../data/accounts.js';
import { figuresKey } from '../data/reports.js';
import type { CategoryChoice } from '../domain/expenses.js';
import type { MonthFigures, Period } from '../domain/reports.js';
import { fontFaces } from './fonts.js';
import { periodName, rupees } from './format.js';
import { esc, STYLE } from './invoice.js';
import type { Lang } from './names.js';
import { t } from './strings.js';

/** Part of a stored PDF's name: raise it when the page below changes, so an old file is not sent again. */
const REPORT_VERSION = 1;

/** Where a summary's PDF is stored; the figures are part of the key, so a changed month is a new file. */
export const reportPdfKey = (business: BusinessRecord, period: Period, figures: MonthFigures, language: Language): string => {
  const { id, name, address, gstin } = business;
  return `reports/${id}/${period.month}-${language}-${figuresKey(REPORT_VERSION, period, figures, name, address, gstin)}.pdf`;
};

/** The owner's own category name, or the category in the language. */
export const categoryText = ({ category, ownCategory }: CategoryChoice, lang: Lang): string =>
  ownCategory ?? t(lang, `category_${category}`);

type Row = { label: string; value: { paise: number } | { count: number }; strong?: true };
type Section = { title: string; rows: Row[]; note?: string };

/** The PDF and the CSV are made from the same rows, so they never disagree (FR-7.3, D33). */
function sectionsOf({ sales, expenses, gstIsCost, profitPaise }: MonthFigures, lang: Lang): Section[] {
  const money = (label: string, paise: number): Row => ({ label, value: { paise } });
  const strong = (label: string, paise: number): Row => ({ ...money(label, paise), strong: true });
  const result = t(lang, profitPaise < 0 ? 'reportLoss' : 'reportProfit');
  const gst: Section = {
    title: t(lang, 'reportGst'),
    rows: [
      money('CGST', sales.cgstPaise),
      money('SGST/UTGST', sales.sgstPaise),
      money('IGST', sales.igstPaise),
      strong(t(lang, 'reportGst'), sales.gstPaise),
    ],
  };
  return [
    {
      title: t(lang, 'reportSales'),
      rows: [
        { label: t(lang, 'reportBills'), value: { count: sales.billCount } },
        strong(t(lang, gstIsCost ? 'reportSales' : 'reportSalesBeforeGst'), sales.taxablePaise),
      ],
    },
    ...(gstIsCost ? [] : [gst]),
    {
      title: t(lang, 'reportExpenses'),
      rows: [
        ...expenses.categories.map((c) => money(categoryText(c, lang), c.amountPaise)),
        strong(t(lang, 'reportExpensesTotal'), expenses.totalPaise),
        money(t(lang, 'reportExpensesGst'), expenses.gstPaise),
        ...(gstIsCost ? [] : [strong(t(lang, 'reportExpensesBeforeGst'), expenses.countedPaise)]),
      ],
    },
    {
      title: result,
      rows: [strong(result, Math.abs(profitPaise))],
      note: t(lang, gstIsCost ? 'reportHowNoGst' : 'reportHowBeforeGst'),
    },
  ];
}

/** The month as one A4 page for the CA. */
export function renderReport(period: Period, figures: MonthFigures, business: BusinessRecord, lang: Lang): string {
  const { address } = business;
  const place = [address.line1, address.line2 ?? '', `${address.city} - ${address.pincode}`].filter((l) => l.trim() !== '');
  const rowHtml = ({ label, value, strong }: Row) => {
    const [name, amount] = [label, 'paise' in value ? rupees(value.paise) : String(value.count)]
      .map(esc)
      .map((c) => (strong ? `<strong>${c}</strong>` : c));
    return `<tr><td>${name}</td><td class="num">${amount}</td></tr>`;
  };
  const sectionHtml = (s: Section) => `<h2>${esc(s.title)}</h2>
<table><tbody>${s.rows.map(rowHtml).join('\n')}</tbody></table>
${s.note ? `<p class="muted">${esc(s.note)}</p>` : ''}`;
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<title>${esc(t(lang, 'reportTitle'))}</title>
<style>${fontFaces('embedded')}\n${STYLE}h2{font-size:14px;margin:20px 0 4px}</style>
</head>
<body>
<div class="sheet">
<div class="top">
<div>
<h1>${esc(business.name)}</h1>
<div>${esc(place.join(', '))}</div>
${business.gstin ? `<div>GSTIN: ${esc(business.gstin)}</div>` : ''}
</div>
<div class="meta"><h1>${esc(t(lang, 'reportTitle'))}</h1><div><strong>${esc(periodName(period, lang))}</strong></div></div>
</div>
${sectionsOf(figures, lang).map(sectionHtml).join('\n')}
<div class="foot"><div class="muted">${esc(t(lang, 'reportNotReturn'))}</div></div>
</div>
</body>
</html>`;
}

/** Paise as a plain number a spreadsheet can add up: 1234567 → "12345.67". Never negative here. */
const plain = (paise: number): string => `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;

/** Quoted when needed; a text a spreadsheet would run as a formula gets an apostrophe in front. */
function cell(text: string): string {
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The same rows as a spreadsheet file. It starts with a byte-order mark, or Excel shows Hindi and Telugu wrongly. */
export function reportCsv(period: Period, figures: MonthFigures, business: BusinessRecord, lang: Lang): string {
  const lines = [
    [t(lang, 'reportTitle'), periodName(period, lang), ''],
    [business.name, business.gstin ? `GSTIN ${business.gstin}` : '', ''],
    [t(lang, 'reportNotReturn'), '', ''],
    ['', '', t(lang, 'reportAmount')],
    ...sectionsOf(figures, lang).flatMap((s) =>
      s.rows.map((r) => [s.title, r.label, 'paise' in r.value ? plain(r.value.paise) : String(r.value.count)]),
    ),
  ];
  return `\uFEFF${lines.map((l) => l.map(cell).join(',')).join('\r\n')}\r\n`;
}

export const REPORT_FORMATS = ['pdf', 'csv'] as const;
