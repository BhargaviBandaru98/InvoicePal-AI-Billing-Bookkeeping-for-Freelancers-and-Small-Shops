import { describe, expect, it } from 'vitest';
import type { Bill } from '../../evals/bills.js';
import { scoreBill, type Drafted } from '../../evals/score.js';

const bill: Bill = {
  id: 'x',
  language: 'en',
  text: '',
  customer: 'ravi',
  lines: [
    { item: 'eggs', qty: 1, unit: 'DOZ', rate: 84 },
    { item: 'milk', qty: 2, unit: 'LTR' },
  ],
};
const eggs = { item: 'eggs' as const, qty: 12, unit: 'PCS' as const, ratePaise: 700, discountPaise: 0, flagged: false };
const milk = { item: 'milk' as const, qty: 2, unit: 'LTR' as const, ratePaise: 5600, discountPaise: 0, flagged: false };
const drafted = (over: Partial<Drafted> = {}): Drafted => ({
  ...{ customer: 'ravi', customerFlagged: false, lines: [eggs, milk], statedTotal: null, totalFlagged: false },
  ...over,
});
const wrong = (over: Partial<Drafted>) => scoreBill(bill, drafted(over)).wrong.map((w) => `${w.field}${w.highlighted ? ' (told)' : ''}`);

describe('scoring a draft (D24)', () => {
  it('counts a draft right in any unit that means the same, with the list price when none was said', () => {
    expect(scoreBill(bill, drafted())).toEqual({ right: 7, fields: 7, wrong: [] });
    expect(scoreBill(bill, drafted({ lines: [milk, eggs], statedTotal: 196 }))).toEqual({ right: 7, fields: 7, wrong: [] });
  });

  it('names each wrong field and whether the owner is told to check it', () => {
    expect(wrong({ customer: null, customerFlagged: true })).toEqual(['customer (told)']);
    expect(wrong({ lines: [eggs, { ...milk, ratePaise: 11_200 }] })).toEqual(['line 2 rate']);
    expect(wrong({ lines: [eggs, { ...milk, unit: 'KGS', discountPaise: 500, flagged: true }] })).toEqual([
      'line 2 quantity (told)',
      'line 2 rate (told)',
      'line 2 discount (told)',
    ]);
    expect(wrong({ statedTotal: 500 })).toEqual(['total']);
  });

  it('counts a missing line as all its fields wrong, and an extra line as one', () => {
    expect(scoreBill(bill, drafted({ lines: [eggs] }))).toMatchObject({ right: 4, fields: 7, wrong: [{ field: 'line 2', highlighted: false }] });
    expect(scoreBill(bill, drafted({ lines: [eggs, milk, milk] }))).toMatchObject({ right: 7, fields: 8, wrong: [{ field: 'extra line' }] });
  });

  it('counts a line read all wrong once, not as missing and extra', () => {
    const junk = { item: null, qty: 1, unit: 'PCS' as const, ratePaise: 100, discountPaise: 0, flagged: true };
    expect(wrong({ lines: [junk, milk] })).toEqual(['line 1 item (told)', 'line 1 quantity (told)', 'line 1 rate (told)']);
  });
});
