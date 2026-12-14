import { describe, expect, it } from 'vitest';
import type { Extraction } from '../../src/agents/extraction.js';
import { leftovers, matchReading, planDraft, totalFlag, unitOf, type Matching } from '../../src/agents/ledger/draft.js';
import type { CustomerRecord, ItemRecord } from '../../src/data/masters.js';

const reading = (over: Partial<Extraction> = {}): Extraction => ({
  intent: 'sale',
  language: 'hi',
  party: { name: 'Ravi Kumar', confidence: 0.9 },
  items: [{ name: 'chawal', quantity: 2.5, unit: 'KGS', rate: 60, discount: null, confidence: 0.9 }],
  statedTotal: null,
  notes: null,
  ...over,
});

const ravi: CustomerRecord = {
  id: 'c1',
  name: 'Ravi Kumar',
  whatsapp: null,
  gstin: null,
  stateCode: '36',
  address: null,
  language: 'hi',
  remindersOff: false,
  archived: false,
  balancePaise: 0,
  oldestUnpaidDate: null,
};
const rice: ItemRecord = {
  id: 'i1',
  name: 'Sona Masoori Rice',
  aliases: ['chawal', 'चावल'],
  hsnSac: '1006',
  unit: 'KGS',
  ratePaise: 6050,
  rateIncludesTax: false,
  gstRate: 500,
  trackStock: false,
  lowStockAt: null,
  archived: false,
  stockQty: 0,
};
const customers = [{ id: 'c1', names: ['Ravi Kumar'] }];
const items = [{ id: 'i1', names: ['Sona Masoori Rice', 'chawal', 'चावल'] }];
const records = { customer: ravi, items: new Map([['i1', rice]]) };
const sure = (id: string) => ({ id, score: 1, how: 'exact' as const });

describe('matching a reading (D21)', () => {
  it('matches by code and leaves only names it could not match for a model', () => {
    const r = reading({ items: [...reading().items, { ...reading().items[0]!, name: 'mangoes' }] });
    const matching = matchReading(r, customers, items);
    expect(matching.customer).toMatchObject({ id: 'c1', how: 'exact' });
    expect(matching.items.map((m) => m?.id ?? null)).toEqual(['i1', null]);
    expect(leftovers(r, matching)).toEqual({ customer: null, items: [{ line: 1, name: 'mangoes' }] });
    expect(leftovers(reading({ party: { name: 'Suresh', confidence: 0.9 } }), { customer: null, items: [sure('i1')] })).toEqual({
      customer: 'Suresh',
      items: [],
    });
  });

  it('reads a unit given as a D12 code or as a word in any of the three languages', () => {
    expect(['KGS', 'kilo', 'Kg', 'కిలో', 'किलो'].map(unitOf)).toEqual(['KGS', 'KGS', 'KGS', 'KGS', 'KGS']);
    expect([null, 'handful', 'kgs '].map(unitOf)).toEqual([null, null, 'KGS']);
  });
});

describe('planning the draft (D21)', () => {
  it('takes the name, HSN, GST rate and tax-inclusion from the item and the rate said', () => {
    const { input, flags } = planDraft(reading({ notes: ' deliver by 5 ' }), { customer: sure('c1'), items: [sure('i1')] }, records, '2026-12-19');
    expect(input).toEqual({
      customerId: 'c1',
      dueDate: '2026-12-19',
      notes: 'deliver by 5',
      lines: [
        {
          itemId: 'i1',
          name: 'Sona Masoori Rice',
          hsnSac: '1006',
          unit: 'KGS',
          qty: 2500,
          ratePaise: 6000,
          rateIncludesTax: false,
          gstRate: 500,
          discount: null,
        },
      ],
    });
    expect(flags).toEqual([]);
  });

  it('uses the list price when none was said in the item\'s own unit, and flags a missing one', () => {
    const noRate = { ...reading().items[0]!, rate: null };
    const same = planDraft(reading({ items: [noRate] }), { customer: sure('c1'), items: [sure('i1')] }, records, 'd');
    expect(same.input.lines[0]).toMatchObject({ ratePaise: 6050 });
    // A price per kilo is not a price per bag.
    const other = planDraft(reading({ items: [{ ...noRate, unit: 'bag' }] }), { customer: sure('c1'), items: [sure('i1')] }, records, 'd');
    expect(other.input.lines[0]).toMatchObject({ unit: 'BAG', ratePaise: 0 });
    expect(other.flags).toEqual([
      { code: 'unit_differs', line: 0, said: 'bag' },
      { code: 'no_rate', line: 0, said: null },
    ]);
  });

  it('gives the line in the item\'s own unit, whatever unit was said', () => {
    const eggs: ItemRecord = { ...rice, id: 'i2', name: 'Eggs', unit: 'PCS', ratePaise: 700 };
    const lists = { customer: ravi, items: new Map([['i1', rice], ['i2', eggs]]) };
    const line = (id: string, x: Partial<Extraction['items'][number]>) =>
      planDraft(reading({ items: [{ ...reading().items[0]!, ...x }] }), { customer: sure('c1'), items: [sure(id)] }, lists, 'd');
    expect(line('i2', { quantity: 1, unit: 'dozen', rate: 84 })).toMatchObject({ input: { lines: [{ unit: 'PCS', qty: 12_000, ratePaise: 700 }] }, flags: [] });
    // A price said with grams is the kilo's, or the whole line's: never a price for one gram.
    expect(line('i1', { quantity: 250, unit: 'g', rate: 60 }).input.lines[0]).toMatchObject({ unit: 'KGS', qty: 250, ratePaise: 6000 });
    expect(line('i1', { quantity: 250, unit: 'g', rate: 15 }).input.lines[0]).toMatchObject({ unit: 'KGS', qty: 250, ratePaise: 6000 });
    expect(line('i1', { quantity: 250, unit: 'g', rate: null }).input.lines[0]).toMatchObject({ unit: 'KGS', ratePaise: 6050 });
    // A model may answer with the price of one gram: 500 g for ₹30 as 0.06. Closest to the list price wins.
    expect(line('i1', { quantity: 500, unit: 'g', rate: 0.06 }).input.lines[0]).toMatchObject({ qty: 500, ratePaise: 6000 });
    // An item not in the list is priced by the kilo too: 200 g at ₹1 a gram, or ₹200 for the line.
    const unknown = (rate: number) =>
      planDraft(reading({ items: [{ ...reading().items[0]!, name: 'saffron', quantity: 200, unit: 'g', rate }] }), { customer: null, items: [null] }, lists, 'd').input.lines[0];
    for (const rate of [1, 200]) expect(unknown(rate)).toMatchObject({ itemId: null, unit: 'KGS', qty: 200, ratePaise: 100_000 });
  });

  it('takes a price it doubts as the amount for the line when the list price says so (D24)', () => {
    const plan = (confidence: number) =>
      planDraft(
        reading({ items: [{ name: 'chawal', quantity: 2, unit: 'kg', rate: 120, discount: null, confidence }] }),
        { customer: sure('c1'), items: [sure('i1')] },
        records,
        'd',
      );
    expect(plan(0.6)).toMatchObject({ input: { lines: [{ ratePaise: 6000 }] }, flags: [{ code: 'low_confidence', line: 0 }] });
    expect(plan(0.95)).toMatchObject({ input: { lines: [{ ratePaise: 12_000 }] }, flags: [] });
  });

  it('keeps an item not in the list as said, at GST 0, and highlights everything unsure', () => {
    const r = reading({
      party: { name: 'Ravi', confidence: 0.5 },
      items: [
        { name: 'mangoes', quantity: 0.0001, unit: null, rate: 100, discount: 10, confidence: 0.6 },
        { name: 'chawl', quantity: 1, unit: 'kg', rate: 60, discount: null, confidence: 0.9 },
      ],
    });
    const matching: Matching = { customer: { id: 'c1', score: 0.7, how: 'part' }, items: [null, { id: 'i1', score: 0.7, how: 'ai' }] };
    const { input, flags } = planDraft(r, matching, records, 'd');
    expect(input.lines[0]).toEqual({
      itemId: null,
      name: 'mangoes',
      hsnSac: null,
      unit: 'PCS',
      qty: 1, // never below a thousandth
      ratePaise: 10000,
      rateIncludesTax: true,
      gstRate: 0,
      discount: { kind: 'amount', value: 1000 },
    });
    expect(flags).toEqual([
      { code: 'customer_match_low', line: null, said: 'Ravi' },
      { code: 'low_confidence', line: null, said: 'Ravi' },
      { code: 'item_not_matched', line: 0, said: 'mangoes' },
      { code: 'low_confidence', line: 0, said: 'mangoes' },
      { code: 'item_matched_by_ai', line: 1, said: 'chawl' },
    ]);
  });

  it('flags a customer it could not match, or one archived since, and drafts for a walk-in', () => {
    const { input, flags } = planDraft(reading(), { customer: sure('c1'), items: [sure('i1')] }, { ...records, customer: null }, 'd');
    expect(input.customerId).toBeNull();
    expect(flags).toEqual([{ code: 'customer_not_matched', line: null, said: 'Ravi Kumar' }]);
    expect(planDraft(reading({ party: { name: null, confidence: 0 } }), { customer: null, items: [sure('i1')] }, records, 'd').flags).toEqual([]);
  });

  it('flags a total said that differs from the bill by more than a rupee', () => {
    expect(totalFlag(reading({ statedTotal: 150 }), 15_000)).toEqual([]);
    expect(totalFlag(reading({ statedTotal: 150 }), 15_100)).toEqual([]);
    expect(totalFlag(reading({ statedTotal: 150 }), 15_101)).toEqual([{ code: 'total_differs', line: null, said: '150' }]);
    expect(totalFlag(reading(), 1)).toEqual([]);
  });
});
