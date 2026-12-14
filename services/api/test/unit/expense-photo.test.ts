import { describe, expect, it } from 'vitest';
import { expenseInstructions, ExpenseReading, expenseOfReading } from '../../src/agents/extractor/expense.js';

// What was copied from the photo of a purchase bill, checked by code (D30). Every bill here is made up.
const reading = (over: Partial<ExpenseReading> = {}): ExpenseReading => ({
  vendor: 'Sri Traders',
  date: '2026-12-10',
  total: 1050,
  cgst: 25,
  sgst: 25,
  igst: null,
  category: 'stock_purchase',
  confidence: 0.9,
  ...over,
});
const read = (over: Partial<ExpenseReading> = {}, vendors: string[] = []) => expenseOfReading(reading(over), vendors, '2026-12-12');

describe('a purchase bill as an expense (D30)', () => {
  it('turns rupees into paise and adds up the GST', () => {
    expect(read({ total: 1171.6, cgst: 49.78, sgst: 49.78 })).toEqual({
      sure: true,
      expense: { date: '2026-12-10', vendor: 'Sri Traders', amountPaise: 117_160, gstPaise: 9_956, category: 'stock_purchase', mode: null },
    });
    expect(read({ cgst: null, sgst: null, igst: 50 }).expense.gstPaise).toBe(5_000);
    // Beside CGST and SGST, an IGST is another column, such as the cess, read wrong (seen on a real bill).
    expect(read({ igst: 0.51 })).toMatchObject({ sure: true, expense: { gstPaise: 5_000 } });
    expect(read({ cgst: null, sgst: null })).toMatchObject({ sure: true, expense: { gstPaise: 0 } });
  });

  it.each([
    ['no total', { total: null }, { amountPaise: null, gstPaise: 0 }],
    ['a total of nothing', { total: 0 }, { amountPaise: null }],
    ['a total above what the app takes', { total: 2_000_000_000 }, { amountPaise: null }],
    ['more GST than any rate gives', { cgst: 300, sgst: 300 }, { amountPaise: 105_000, gstPaise: 0 }],
    ['CGST that is not the same as SGST', { cgst: 25, sgst: 52 }, { amountPaise: 105_000, gstPaise: 0 }],
    ['a date after today', { date: '2026-12-13' }, { date: null }],
    ['a date that does not exist', { date: '2026-02-30' }, { date: null }],
    ['a date in words', { date: '10 Dec' }, { date: null }],
    ['a blank vendor', { vendor: '  ' }, { vendor: null }],
    ['a low confidence', { confidence: 0.5 }, { amountPaise: 105_000 }],
  ])('leaves out what cannot be right and is not sure: %s', (_name, over, expected) => {
    expect(read(over)).toMatchObject({ sure: false, expense: expected });
  });

  it('names a vendor as the shop already does, only when the names are nearly the same', () => {
    expect(read({ vendor: 'SRI TRADERS.' }, ['Auto Anna', 'Sri Traders']).expense.vendor).toBe('Sri Traders');
    expect(read({ vendor: 'श्री ट्रेडर्स' }, ['श्री ट्रेडर्स ']).expense.vendor).toBe('श्री ट्रेडर्स ');
    expect(read({ vendor: 'Sri Lakshmi Stores' }, ['Sri Traders']).expense.vendor).toBe('Sri Lakshmi Stores');
    expect(read({ vendor: `  ${'A'.repeat(120)} ` }).expense.vendor).toHaveLength(100);
  });

  it('refuses a reply outside the schema and tells the model why it is asked again', () => {
    expect(ExpenseReading.safeParse(reading({ total: -1 })).success).toBe(false);
    expect(ExpenseReading.safeParse({ ...reading(), category: 'food' }).success).toBe(false);
    expect(expenseInstructions(null)).not.toContain('rejected');
    expect(expenseInstructions('bad reply')).toContain('rejected (bad reply)');
  });
});
