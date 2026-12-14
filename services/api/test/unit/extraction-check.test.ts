import { describe, expect, it } from 'vitest';
import type { Extraction } from '../../src/agents/extraction.js';
import { checkExtraction, doubtLineAmounts } from '../../src/agents/extractor/check.js';
import type { ItemCandidate } from '../../src/agents/extractor/parser.js';

const items: ItemCandidate[] = [{ id: 'milk', names: ['Milk', 'doodh'], unit: 'LTR', ratePaise: 5600 }];
const customers = [{ id: 'irfan', names: ['Mohammed Irfan'] }];
const reading = (rate: number, name = 'Milk'): Extraction => ({
  intent: 'sale',
  language: 'en',
  party: { name: 'Irfan bhai', confidence: 0.95 },
  items: [{ name, quantity: 2, unit: 'litre', rate, discount: null, confidence: 0.98 }],
  statedTotal: null,
  notes: null,
});

describe('checking a model\'s reading (D24)', () => {
  it('doubts a price that fits the list only as the amount for the line', () => {
    const confidence = (x: Extraction) => doubtLineAmounts(x, items).items[0]!.confidence;
    expect(confidence(reading(112))).toBe(0.6);
    expect(confidence(reading(56))).toBe(0.98);
    expect(confidence(reading(80))).toBe(0.98);
    expect(confidence(reading(112, 'mangoes'))).toBe(0.98);
  });

  it('knows a customer said with a word of respect', () => {
    expect(checkExtraction(reading(56), customers, items)).toEqual({ sure: true, unsure: [] });
  });
});
