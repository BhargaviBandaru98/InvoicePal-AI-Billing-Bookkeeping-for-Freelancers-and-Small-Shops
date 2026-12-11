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

/** "2026-12-18" → "18-12-2026". */
export const indianDate = (iso: string): string => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
