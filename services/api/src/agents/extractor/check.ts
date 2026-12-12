import { LOW_CONFIDENCE, type Extraction } from '../extraction.js';
import { matchName, SURE_MATCH, type Candidate } from '../ledger/match.js';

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
    const party = matchName(extraction.party.name, customers);
    if (!party || party.score < SURE_MATCH) unsure.push('customer not matched');
    if (extraction.party.confidence < LOW_CONFIDENCE) unsure.push('low confidence');
  }
  for (const item of extraction.items) {
    const match = matchName(item.name, items);
    if (!match) unsure.push('item not in the list');
    else if (match.score < SURE_MATCH) unsure.push('item match is low');
    if (item.confidence < LOW_CONFIDENCE) unsure.push('low confidence');
  }
  return { sure: unsure.length === 0, unsure: [...new Set(unsure)] };
}
