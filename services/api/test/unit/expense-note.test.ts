import { describe, expect, it } from 'vitest';
import { numbersIn } from '../../src/agents/extractor/parser.js';
import { expenseNoteInstructions, ExpenseNoteReading, expenseOfNote } from '../../src/agents/extractor/expense-note.js';

// What a model read in a spoken or typed note about an expense, checked by code (D31).
const reading = (over: Partial<ExpenseNoteReading> = {}): ExpenseNoteReading => ({
  vendor: 'Auto Anna',
  date: null,
  amount: 80,
  gst: null,
  category: 'transport',
  mode: null,
  confidence: 0.9,
  ...over,
});
const read = (over: Partial<ExpenseNoteReading> = {}, vendors: string[] = []) =>
  expenseOfNote(reading(over), 'Auto Anna 80, 80.50 or 105', vendors, '2026-12-12');

describe('a note as an expense (D31)', () => {
  it('needs only an amount: no day, vendor or GST said is not a doubt', () => {
    expect(read({ vendor: null, amount: 80.5 })).toEqual({
      sure: true,
      expense: { date: null, vendor: null, amountPaise: 8_050, gstPaise: 0, category: 'transport', mode: null },
    });
    expect(read({ date: '2026-12-11', gst: 5, amount: 105, mode: 'upi' })).toMatchObject({
      sure: true,
      expense: { date: '2026-12-11', amountPaise: 10_500, gstPaise: 500, mode: 'upi' },
    });
    expect(read({ vendor: 'auto anna' }, ['Auto Anna']).expense.vendor).toBe('Auto Anna');
  });

  it.each([
    ['no amount', { amount: null }, { amountPaise: null }],
    ['an amount of nothing', { amount: 0 }, { amountPaise: null }],
    ['more GST than any rate gives', { gst: 60 }, { amountPaise: 8_000, gstPaise: 0 }],
    ['a day after today', { date: '2026-12-13' }, { date: null }],
    ['an amount that is not in the note', { amount: 60 }, { amountPaise: 6_000 }],
    ['a low confidence', { confidence: 0.5 }, { amountPaise: 8_000 }],
  ])('leaves out what cannot be right and is not sure: %s', (_name, over, expected) => {
    expect(read(over)).toMatchObject({ sure: false, expense: expected });
  });

  it.each([
    ['నిన్న శ్రీను కి అరవై రూపాయలు', [60]],
    ['కరెంటు బిల్లు రెండు వేల మూడు వందలు కట్టాను', [2300]],
    ['दुकान का किराया आठ हज़ार रुपये दिया', [8000]],
    ['dhai sau rupaye chai nashta', [250]],
    ['Metro 11,800 including 1800 GST', [11800, 1800]],
    ['Auto Anna 9876543210 ko 80', [80]],
    ['petrol', []],
  ])('finds the numbers in "%s"', (text, expected) => {
    expect(numbersIn(text)).toEqual(expected);
  });

  it('tells the model the day, and why it is asked again', () => {
    expect(expenseNoteInstructions('2026-12-13', null)).toContain('Today is Sunday, 2026-12-13.');
    expect(expenseNoteInstructions('2026-12-13', null)).not.toContain('rejected');
    expect(expenseNoteInstructions('2026-12-13', 'bad reply')).toContain('rejected (bad reply)');
  });
});
