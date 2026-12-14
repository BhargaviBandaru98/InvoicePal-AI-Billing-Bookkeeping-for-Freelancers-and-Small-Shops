import { describe, expect, it } from 'vitest';
import { Extraction } from '../../src/agents/extraction.js';
import { parseBill, type ItemCandidate } from '../../src/agents/extractor/parser.js';
import type { Candidate } from '../../src/agents/ledger/match.js';

const items: ItemCandidate[] = [
  { id: 'rice', names: ['Sona Masoori Rice', 'chawal', 'चावल', 'బియ్యం'], unit: 'KGS', ratePaise: 6050 },
  { id: 'dal', names: ['Toor Dal', 'arhar', 'तूर दाल', 'కందిపప్పు'], unit: 'KGS', ratePaise: 14000 },
  { id: 'sugar', names: ['Sugar', 'cheeni', 'चीनी', 'చక్కెర'], unit: 'KGS', ratePaise: 4500 },
  { id: 'soap', names: ['Lux Soap'], unit: 'PCS', ratePaise: 3500 },
  { id: 'oil', names: ['Sunflower Oil', 'tel'], unit: 'LTR', ratePaise: 16000 },
];
const customers: Candidate[] = [
  { id: 'ravi', names: ['Ravi Kumar'] },
  { id: 'lakshmi', names: ['Lakshmi'] },
  { id: 'ramesh', names: ['Ramesh'] },
];

const parse = (text: string, intent: 'sale' | 'expense' = 'sale') => parseBill({ text, intent, customers, items });

describe('our own bill parser (D17)', () => {
  it('reads an English bill with a customer, quantities, units and prices', () => {
    const result = parse('Ravi Kumar, 2 kg chawal 60, 1 kg toor dal ₹140');
    expect(result.sure).toBe(true);
    expect(result.party).toMatchObject({ id: 'ravi', score: 1 });
    expect(result.matches.map((m) => m?.id)).toEqual(['rice', 'dal']);
    expect(result.extraction).toMatchObject({
      intent: 'sale',
      party: { name: 'Ravi Kumar', confidence: 0.9 },
      items: [
        { name: 'chawal', quantity: 2, unit: 'KGS', rate: 60, discount: null, confidence: 0.9 },
        { name: 'toor dal', quantity: 1, unit: 'KGS', rate: 140, confidence: 0.95 },
      ],
      statedTotal: null,
    });
    expect(() => Extraction.parse(result.extraction)).not.toThrow();
  });

  it('reads Hindi in Latin letters with number words and a per-kilo price', () => {
    const result = parse('Ravi Kumar ko do kilo chawal saath rupaye kilo aur ek kilo cheeni');
    expect(result.sure).toBe(true);
    expect(result.extraction.language).toBe('hi');
    expect(result.extraction.party.name).toBe('Ravi Kumar');
    expect(result.extraction.items).toMatchObject([
      { name: 'chawal', quantity: 2, unit: 'KGS', rate: 60, confidence: 0.95 },
      { name: 'cheeni', quantity: 1, unit: 'KGS', rate: null, confidence: 0.85 },
    ]);
  });

  it('reads Hindi in Devanagari, and a line amount it divides by the quantity', () => {
    const result = parse('रमेश को २ किलो चावल १२० रुपये');
    expect(result.extraction.language).toBe('hi');
    expect(result.party).toMatchObject({ id: 'ramesh', how: 'spelling' });
    // ₹120 for 2 kg is close to 2 × ₹60.50, so it is the line amount: rate ₹60.
    expect(result.extraction.items).toEqual([
      { name: 'चावल', quantity: 2, unit: 'KGS', rate: 60, discount: null, confidence: 0.85 },
    ]);
    expect(result.sure).toBe(true);
  });

  it('reads Telugu with the -కి customer suffix', () => {
    const result = parse('లక్ష్మికి 3 కిలో బియ్యం 180 రూపాయలు');
    expect(result.extraction.language).toBe('te');
    expect(result.party).toMatchObject({ id: 'lakshmi', how: 'spelling' });
    expect(result.extraction.items).toMatchObject([{ name: 'బియ్యం', quantity: 3, unit: 'KGS', rate: 60 }]);
    expect(result.sure).toBe(true);
  });

  it('reads Telugu number words in Latin letters', () => {
    const result = parse('rendu kilo biyyam');
    expect(result.extraction.language).toBe('te');
    expect(result.extraction.items).toMatchObject([{ quantity: 2, unit: 'KGS', rate: null }]);
    expect(result.matches[0]).toMatchObject({ id: 'rice', how: 'spelling' });
    expect(result.sure).toBe(true);
  });

  it('reads compound number words and gives the quantity in the item\'s unit', () => {
    const result = parse('two hundred fifty grams sugar, do sau pachaas gram cheeni');
    expect(result.extraction.items.map((i) => [i.quantity, i.unit])).toEqual([
      [0.25, 'KGS'],
      [0.25, 'KGS'],
    ]);
    expect(result.sure).toBe(true);
  });

  it('turns a smaller unit and its line amount into the item\'s unit and rate', () => {
    // 500 ml of a ₹160 a litre item for ₹80: half a litre at ₹160, not ₹0.16 a ml.
    expect(parse('500 ml tel 80').extraction.items).toMatchObject([{ quantity: 0.5, unit: 'LTR', rate: 160 }]);
    expect(parse('300 g chawal 18').extraction.items).toMatchObject([{ quantity: 0.3, unit: 'KGS', rate: 60 }]);
  });

  it('reads the rate\'s own unit after the price', () => {
    expect(parse('250 g cheeni ₹44/kg').extraction.items).toMatchObject([{ quantity: 0.25, unit: 'KGS', rate: 44 }]);
    expect(parse('2 kg cheeni 5 rupaye per 100 gram').unsure).toContain('numbers left over');
    expect(parse('1 dozen Lux Soap ₹34 each').extraction.items).toMatchObject([{ quantity: 12, unit: 'PCS', rate: 34 }]);
  });

  it('gives the item\'s unit when none was said, at lower confidence', () => {
    expect(parse('5 Lux Soap').extraction.items).toMatchObject([{ quantity: 5, unit: 'PCS', rate: null, confidence: 0.85 }]);
  });

  it('takes a price followed by "/kg" or "per" as the rate', () => {
    expect(parse('chawal 3 kg ₹60/kg').extraction.items[0]).toMatchObject({ quantity: 3, rate: 60 });
    expect(parse('3 kg chawal 60 per kg').extraction.items[0]).toMatchObject({ quantity: 3, rate: 60 });
    expect(parse('3 kg chawal rs.60 each').extraction.items[0]).toMatchObject({ quantity: 3, rate: 60 });
  });

  it('reads the stated total and items split by "and" or new lines', () => {
    const result = parse('2 kg chawal 121 and 2 Lux Soap 70\ntotal 191');
    expect(result.extraction.statedTotal).toBe(191);
    expect(result.extraction.items).toMatchObject([
      { quantity: 2, rate: 60.5 },
      { name: 'Lux Soap', quantity: 2, rate: 35 },
    ]);
    expect(result.sure).toBe(true);
  });

  it('is not sure when a price fits neither the rate nor the line amount', () => {
    const result = parse('2 kg chawal 500');
    expect(result.sure).toBe(false);
    expect(result.unsure).toContain('unmarked price unclear');
    expect(result.extraction.items[0]).toMatchObject({ rate: 500, confidence: 0.6 });
  });

  it('is not sure about an item that is not in the list, and knows one by part of its name', () => {
    expect(parse('2 kg mangoes 100').unsure).toContain('item not in the list');
    const partly = parse('2 kg rice 121');
    // Read right, so no model is asked; the draft highlights the match for the owner (D24).
    expect(partly.matches[0]).toMatchObject({ id: 'rice', how: 'part' });
    expect(partly.sure).toBe(true);
  });

  it.each([
    ['Ravi Kumar 2 kg chawal 60', 'ravi'],
    ['2 kg chawal 60 for Lakshmi', 'lakshmi'],
    ['2 kg chawal 60 Ramesh', 'ramesh'],
    ['Bill for Ramesh: 2 kg chawal 60', 'ramesh'],
    ['do kilo chawal 60 Ravi bhai ko', 'ravi'],
    ['Ramesh ku rendu kilola chawal kilo 60', 'ramesh'],
    ['రమేష్\u200cకు 2 కిలోల బియ్యం కిలో 60 రూపాయలు', 'ramesh'],
  ])('finds the customer wherever the name is: %s', (text, customer) => {
    const result = parse(text);
    expect(result).toMatchObject({ sure: true, party: { id: customer } });
    expect(result.extraction.items).toMatchObject([{ quantity: 2, unit: 'KGS', rate: 60 }]);
  });

  it('reads one of a unit, parts of a unit and where the money is, and never a phone number', () => {
    const items = (text: string) => parse(text).extraction.items;
    expect(items('kilo cheeni 45, paav kilo chawal')).toMatchObject([
      { quantity: 1, unit: 'KGS', rate: 45 },
      { quantity: 0.25, unit: 'KGS', rate: null },
    ]);
    expect(items('one and a half kg sugar at 44')).toMatchObject([{ quantity: 1.5, rate: 44 }]);
    expect(items('2 lux soap rs 35')).toMatchObject([{ quantity: 2, rate: 35 }]);
    expect(items('500 ml tel for 80 rupees')).toMatchObject([{ quantity: 0.5, unit: 'LTR', rate: 160 }]);
    expect(items('2 kg sugar 90, call 9876543210')).toMatchObject([{ quantity: 2, rate: 45 }]);
  });

  it('is not sure about an unknown customer, a discount, left-over numbers or no quantity', () => {
    expect(parse('for Suresh 2 kg chawal').unsure).toContain('customer not matched');
    expect(parse('2 kg chawal 121 discount 10').unsure).toContain('discount');
    expect(parse('2 kg chawal 60 70 80').unsure).toContain('numbers left over');
    expect(parse('chawal').unsure).toContain('no quantity');
    expect(parse('').unsure).toEqual(['no items']);
  });

  it('is not sure when the unit cannot be the item\'s unit', () => {
    expect(parse('2 litre chawal').unsure).toContain('unit does not fit the item');
  });

  it('keeps the intent the owner chose', () => {
    expect(parse('1 l tel 160', 'expense').extraction).toMatchObject({ intent: 'expense', items: [{ unit: 'LTR' }] });
  });
});
