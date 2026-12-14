import type { Unit } from '../src/data/masters.js';
import { convert } from '../src/agents/units.js';
import { ITEMS, type Bill, type CustomerKey, type ExpectedLine, type ItemKey } from './bills.js';

// Compares a drafted bill with the expected one, field by field (D24). Pure.

/** The draft the agents made, with the shop's records as the keys of bills.ts. */
export type Drafted = {
  customer: CustomerKey | null;
  /** The owner is told to check the customer. */
  customerFlagged: boolean;
  lines: {
    item: ItemKey | null;
    qty: number;
    unit: Unit;
    ratePaise: number;
    discountPaise: number;
    /** The owner is told to check this line. */
    flagged: boolean;
  }[];
  statedTotal: number | null;
  /** The owner is told that the total said is not the bill's total. */
  totalFlagged: boolean;
};

/** One field that came out wrong; a wrong field nobody points out to the owner is the worst kind. */
export type Wrong = { field: string; expected: string; got: string; highlighted: boolean };
export type Score = { right: number; fields: number; wrong: Wrong[] };

type DraftedLine = Drafted['lines'][number];

/** A draft may give 250 g at 4.5 paise a gram for a quarter kilo at ₹45: the same line, within half a percent. */
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, b * 0.005);

function scoreLine(expected: ExpectedLine, got: DraftedLine, at: string): Score {
  // One expected unit in the draft's unit; null when they cannot be compared (kilos and litres).
  const size = expected.unit === null ? 1 : convert(1, expected.unit, got.unit);
  const ratePaise = Math.round((expected.rate ?? (expected.item ? ITEMS[expected.item].rate : 0)) * 100);
  const discountPaise = Math.round((expected.discount ?? 0) * 100);
  const checks: [string, boolean, string, string][] = [
    ['item', got.item === expected.item, expected.item ?? 'not in the list', got.item ?? 'not in the list'],
    ['quantity', size !== null && Math.abs(got.qty - expected.qty * size) < 0.0015, `${expected.qty} ${expected.unit ?? ''}`, `${got.qty} ${got.unit}`],
    ['rate', size !== null && near(got.ratePaise * size, ratePaise), `₹${ratePaise / 100}`, `₹${got.ratePaise / 100} a ${got.unit}`],
    ...(discountPaise > 0 || got.discountPaise > 0
      ? [['discount', got.discountPaise === discountPaise, `₹${discountPaise / 100}`, `₹${got.discountPaise / 100}`] as [string, boolean, string, string]]
      : []),
  ];
  return {
    right: checks.filter(([, ok]) => ok).length,
    fields: checks.length,
    wrong: checks.flatMap(([field, ok, want, have]) =>
      ok ? [] : [{ field: `${at} ${field}`, expected: want.trim(), got: have, highlighted: got.flagged }],
    ),
  };
}

export function scoreBill(bill: Bill, got: Drafted): Score {
  const scores: Score[] = [];
  const one = (field: string, expected: unknown, have: unknown, highlighted: boolean) =>
    scores.push(
      expected === have
        ? { right: 1, fields: 1, wrong: [] }
        : { right: 0, fields: 1, wrong: [{ field, expected: String(expected), got: String(have), highlighted }] },
    );

  one('customer', bill.customer, got.customer, got.customerFlagged);
  // A total nobody said does no harm when it is the bill's own: it is only compared with the bill to warn the owner.
  const own = bill.lines.reduce((sum, l) => sum + l.qty * (l.rate ?? (l.item ? ITEMS[l.item].rate : 0)) - (l.discount ?? 0), 0);
  const harmless = bill.total === undefined && got.statedTotal !== null && Math.abs(got.statedTotal - own) <= 1;
  if (!harmless && (bill.total !== undefined || got.statedTotal !== null)) one('total', bill.total ?? null, got.statedTotal, got.totalFlagged);

  // Each expected line takes the drafted line that fits it best; then those that fit nowhere are paired in order, so
  // a line read all wrong is one wrong line and not a missing and an extra one.
  const left = [...got.lines];
  const paired = bill.lines.map((expected, i) => {
    const ranked = left.map((l) => ({ l, score: scoreLine(expected, l, `line ${i + 1}`) })).sort((a, b) => b.score.right - a.score.right);
    const best = ranked[0];
    if (!best || best.score.right === 0) return null;
    left.splice(left.indexOf(best.l), 1);
    return best.score;
  });
  bill.lines.forEach((expected, i) => {
    const at = `line ${i + 1}`;
    const other = paired[i] ? undefined : left.shift();
    const score = paired[i] ?? (other && scoreLine(expected, other, at));
    if (score) {
      scores.push(score);
      return;
    }
    const fields = expected.discount === undefined ? 3 : 4;
    const wrong = { field: at, expected: expected.item ?? 'a line not in the list', got: 'no such line', highlighted: got.totalFlagged };
    scores.push({ right: 0, fields, wrong: [wrong] });
  });
  for (const extra of left) {
    const what = `${extra.qty} ${extra.unit} ${extra.item ?? 'not in the list'}`;
    scores.push({ right: 0, fields: 1, wrong: [{ field: 'extra line', expected: 'none', got: what, highlighted: extra.flagged }] });
  }

  return {
    right: scores.reduce((sum, s) => sum + s.right, 0),
    fields: scores.reduce((sum, s) => sum + s.fields, 0),
    wrong: scores.flatMap((s) => s.wrong),
  };
}
