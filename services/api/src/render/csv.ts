/** A text, or a number a spreadsheet can add up. */
export type Cell = string | { number: string };

/** Paise as a plain number: 1234567 → 12345.67. */
export const money = (paise: number): Cell => {
  const abs = Math.abs(paise);
  return { number: `${paise < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}` };
};

/** Quoted when needed; a text a spreadsheet would run as a formula gets an apostrophe in front. */
function cell(value: Cell): string {
  if (typeof value !== 'string') return value.number;
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A spreadsheet file. It starts with a byte-order mark, or Excel shows Hindi and Telugu wrongly. */
export const csv = (rows: readonly (readonly Cell[])[]): string =>
  `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
