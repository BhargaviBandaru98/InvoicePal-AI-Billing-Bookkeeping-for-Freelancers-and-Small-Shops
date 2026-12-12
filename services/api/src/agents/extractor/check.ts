import { LOW_CONFIDENCE, type Extraction } from '../extraction.js';
import { inItemUnit, unitOf } from '../ledger/draft.js';
import { matchCustomer, matchName, readRight, type Candidate } from '../ledger/match.js';
import type { ItemCandidate } from './parser.js';

/**
 * Whether a model's extraction can be taken as read (D19): the same bar as our parser's (D17). The customer and
 * every item match the business's lists, and nothing is below the confidence the review screen highlights.
 */
export function checkExtraction(
  extraction: Extraction,
  customers: readonly Candidate[],
  items: readonly Candidate[],
): { sure: boolean; unsure: string[] } {
  const unsure: string[] = [];
  if (extraction.items.length === 0) unsure.push('no items');
  if (extraction.party.name !== null) {
    const party = matchCustomer(extraction.party.name, customers);
    if (!party || !readRight(party)) unsure.push('customer not matched');
    if (extraction.party.confidence < LOW_CONFIDENCE) unsure.push('low confidence');
  }
  for (const item of extraction.items) {
    const match = matchName(item.name, items);
    if (!match) unsure.push('item not in the list');
    else if (!readRight(match)) unsure.push('item match is low');
    if (item.confidence < LOW_CONFIDENCE) unsure.push('low confidence');
  }
  return { sure: unsure.length === 0, unsure: [...new Set(unsure)] };
}

/**
 * Doubts a model's price that is not near the shop's own price but would be, were it the amount for the whole line
 * ("2 litre milk 112" at ₹56 a litre): models take it for the rate and say they are certain (D24). Below the
 * highlight bar, the draft uses the amount per unit and the owner is told to check the line.
 */
export function doubtLineAmounts(extraction: Extraction, items: readonly ItemCandidate[]): Extraction {
  return {
    ...extraction,
    items: extraction.items.map((x) => {
      const match = matchName(x.name, items);
      const item = match && items.find((i) => i.id === match.id);
      const own = item ? inItemUnit(x, unitOf(x.unit), item) : null;
      return own && own.lineAmount !== null ? { ...x, confidence: Math.min(x.confidence, 0.6) } : x;
    }),
  };
}
