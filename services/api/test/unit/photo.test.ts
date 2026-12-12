import { describe, expect, it } from 'vitest';
import { PhotoReading, photoInstructions, readingOfPhoto } from '../../src/agents/extractor/photo.js';

// Photo bills (D29). Every bill here is made up.
type Row = PhotoReading['items'][number];
const row = (name: string, fields: Partial<Row>): Row => ({ name, quantity: 1, unit: null, rate: null, amount: null, confidence: 0.9, ...fields });
const photo = (items: Row[], fields: Partial<PhotoReading> = {}): PhotoReading => ({
  language: 'en',
  party: { name: null, confidence: 1 },
  items,
  taxAdded: null,
  discount: null,
  total: null,
  notes: null,
  ...fields,
});
/** What the draft's lines add up to, in rupees. */
const adds = (p: PhotoReading) =>
  readingOfPhoto(p, 'sale').items.reduce((sum, i) => sum + Math.round(Math.round((i.rate ?? 0) * 100) * i.quantity) / 100 - (i.discount ?? 0), 0);

describe('a copied bill as a reading (D29)', () => {
  it('takes the price per unit from the amount at the end of the row', () => {
    const reading = readingOfPhoto(photo([row('Dal', { quantity: 3, unit: 'kg', amount: 240 }), row('Stitching', { quantity: null, amount: 70 })], { total: 310 }), 'sale');
    expect(reading).toMatchObject({
      intent: 'sale',
      statedTotal: 310,
      items: [
        { name: 'Dal', quantity: 3, unit: 'kg', rate: 80, discount: null, confidence: 0.9 },
        { name: 'Stitching', quantity: 1, rate: 70 },
      ],
    });
  });

  it('uses quantity times rate when a row has no amount, and leaves a list without prices unpriced', () => {
    const reading = readingOfPhoto(photo([row('Rice', { quantity: 2, rate: 60 }), row('Salt', { quantity: 5 })]), 'sale');
    expect(reading.items.map((i) => i.rate)).toEqual([60, null]);
    expect(reading.statedTotal).toBeNull();
  });

  it('lowers the confidence of a row whose quantity, rate and amount do not agree', () => {
    const reading = readingOfPhoto(photo([row('Oil', { quantity: 28, rate: 150, amount: 300 }), row('Atta', { quantity: 2, rate: 49.75, amount: 99 })]), 'sale');
    expect(reading.items.map((i) => i.confidence)).toEqual([0.65, 0.9]);
  });

  it('spreads a discount on the whole bill over the rows, to the last paisa', () => {
    const p = photo([row('A', { amount: 100 }), row('B', { amount: 100 }), row('C', { amount: 100 })], { discount: 100, total: 200 });
    expect(readingOfPhoto(p, 'sale').items.map((i) => i.discount)).toEqual([33.33, 33.33, 33.34]);
    expect(adds(p)).toBeCloseTo(200);
  });

  it('puts GST added under the rows into the prices, with a discount too', () => {
    const rows = [row('Tiles', { quantity: 10, rate: 100, amount: 1000 }), row('Glue', { quantity: 2, rate: 250, amount: 500 })];
    expect(adds(photo(rows, { taxAdded: 270, total: 1770 }))).toBeCloseTo(1770);
    expect(adds(photo(rows, { taxAdded: 270, discount: 70, total: 1700 }))).toBeCloseTo(1700);
  });

  it('leaves the rows alone when they already add to the total, or when nothing explains it', () => {
    const rows = [row('Shirt', { quantity: 2, rate: 499.5, amount: 999 })];
    // A GST summary of prices that include it, and a discount already taken in the rows.
    expect(adds(photo(rows, { taxAdded: 47.57, discount: 100, total: 999 }))).toBe(999);
    const unexplained = readingOfPhoto(photo(rows, { discount: 50, total: 700 }), 'sale');
    expect(unexplained).toMatchObject({ statedTotal: 700, items: [{ rate: 499.5, discount: null }] });
  });

  it('reads an empty photo as a bill with no items', () => {
    expect(readingOfPhoto(photo([], { total: 100, discount: 5 }), 'expense')).toMatchObject({ intent: 'expense', items: [], statedTotal: 100 });
  });
});

describe('the photo instructions (D29)', () => {
  it('ask for the customer of a sale and the shop of an expense, and say why a reply was refused', () => {
    expect(photoInstructions('sale', null)).toContain('the customer (not the shop at the top)');
    expect(photoInstructions('expense', 'items: Required')).toContain('rejected (items: Required)');
  });
});
