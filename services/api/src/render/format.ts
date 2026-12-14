import type { Period } from '../domain/reports.js';

/** Indian number and date formats for the invoice (FR-8.3). Whole numbers in, text out; no floats. */

/** 12345678 → "1,23,456" style grouping of a run of digits. */
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

/** 12345678 paise → "₹1,23,456.78"; -25 → "-₹0.25". */
export function rupees(paise: number): string {
  const abs = Math.abs(paise);
  const whole = Math.floor(abs / 100).toString();
  const fraction = (abs % 100).toString().padStart(2, '0');
  return `${paise < 0 ? '-' : ''}₹${groupIndian(whole)}.${fraction}`;
}

/** A whole number of thousandths or hundredths as a decimal with trailing zeros removed: 2500, 3 → "2.5". */
function fixed(value: number, places: number): string {
  const sign = value < 0 ? '-' : '';
  const text = Math.abs(value)
    .toString()
    .padStart(places + 1, '0');
  const whole = text.slice(0, -places);
  const fraction = text.slice(-places).replace(/0+$/, '');
  return `${sign}${whole}${fraction ? `.${fraction}` : ''}`;
}

/** Thousandths of a unit: 2500 → "2.5". */
export const quantity = (thousandths: number): string => fixed(thousandths, 3);

/** Hundredths of a percent: 1800 → "18%", 25 → "0.25%". */
export const percent = (hundredths: number): string => `${fixed(hundredths, 2)}%`;

/** Whole rupees, for reading: 12345678 → "₹1,23,457". */
export const wholeRupees = (paise: number): string => rupees(Math.round(paise / 100) * 100).slice(0, -3);

const LOCALES = { en: 'en-IN', hi: 'hi-IN', te: 'te-IN' } as const;

/** "2026-12" → "December 2026", in the language, with the digits 0 to 9. */
export const monthName = (month: string, lang: keyof typeof LOCALES): string =>
  new Intl.DateTimeFormat(LOCALES[lang], {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
    numberingSystem: 'latn',
  }).format(new Date(`${month}-01T00:00:00Z`));

/** "December 2026", or "15 November 2026 – 14 December 2026" for a shop whose month starts on another day (D34). */
export function periodName({ month, from, to }: Period, lang: keyof typeof LOCALES): string {
  if (from.endsWith('-01')) return monthName(month, lang);
  const day = new Intl.DateTimeFormat(LOCALES[lang], { dateStyle: 'long', timeZone: 'UTC', numberingSystem: 'latn' });
  return [from, to].map((d) => day.format(new Date(`${d}T00:00:00Z`))).join(' – ');
}

/** "2026-12-18" → "18-12-2026". */
export const indianDate = (iso: string): string => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
