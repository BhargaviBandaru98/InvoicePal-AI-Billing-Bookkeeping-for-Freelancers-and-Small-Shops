import { z } from 'zod';
import type { CaptureFlag } from '../../data/captures.js';
import { UNITS, type CustomerRecord, type ItemRecord, type Unit } from '../../data/masters.js';
import type { DraftInput } from '../../domain/draft.js';
import { MAX_LINES } from '../../domain/invoice.js';
import { LOW_CONFIDENCE, type Extraction } from '../extraction.js';
import { UNIT_BY_WORD } from '../extractor/words.js';
import { matchName, SURE_MATCH, type Candidate } from './match.js';

// The Ledger agent's own code (D21): a reading matched to the business's lists and turned into draft invoice lines,
// with what the owner must check. Pure: the agent loads the records and saves the draft.

const NameMatch = z.object({
  id: z.string(),
  score: z.number().min(0).max(1),
  how: z.enum(['exact', 'alias', 'spelling', 'part', 'ai']),
});
export type NameMatch = z.infer<typeof NameMatch>;

/** The customer and each item of a reading, matched or null; items in the reading's order. */
export const Matching = z.object({ customer: NameMatch.nullable(), items: z.array(NameMatch.nullable()) });
export type Matching = z.infer<typeof Matching>;

/** Matches the reading's names by code, cheapest rule first (D17). */
export function matchReading(extraction: Extraction, customers: readonly Candidate[], items: readonly Candidate[]): Matching {
  const name = extraction.party.name;
  return {
    customer: name === null ? null : matchName(name, customers),
    items: extraction.items.map((item) => matchName(item.name, items)),
  };
}

/** Names code did not match at all, for a model to try (D21); low matches are kept and highlighted instead. */
export function leftovers(extraction: Extraction, matching: Matching): { customer: string | null; items: { line: number; name: string }[] } {
  return {
    customer: extraction.party.name !== null && matching.customer === null ? extraction.party.name : null,
    items: extraction.items.flatMap((item, line) => (matching.items[line] === null ? [{ line, name: item.name }] : [])),
  };
}

/** A unit as our parser gives it (a D12 code) or as a model says it ("kilo", "కిలో"); null when not known. */
export function unitOf(said: string | null): Unit | null {
  if (said === null) return null;
  const word = said.trim();
  if ((UNITS as readonly string[]).includes(word)) return word as Unit;
  return UNIT_BY_WORD.get(word.toLowerCase()) ?? null;
}

const paise = (rupees: number) => Math.round(rupees * 100);

/** Highlights for one matched name: by a model, or below a sure match. */
function matchFlags(match: NameMatch, kind: 'customer' | 'item', line: number | null, said: string): CaptureFlag[] {
  if (match.how === 'ai') return [{ code: `${kind}_matched_by_ai`, line, said }];
  if (match.score < SURE_MATCH) return [{ code: `${kind}_match_low`, line, said }];
  return [];
}

/**
 * The draft as the owner would give it, from the reading and the matched records (D21). An item in the list gives
 * its name, HSN, GST rate and whether its price includes GST; its price is used only when none was said in its own
 * unit. An item not in the list keeps the name said, GST rate 0 and no HSN, flagged for the owner.
 */
export function planDraft(
  extraction: Extraction,
  matching: Matching,
  records: { customer: CustomerRecord | null; items: ReadonlyMap<string, ItemRecord> },
  dueDate: string,
): { input: DraftInput; flags: CaptureFlag[] } {
  const flags: CaptureFlag[] = [];
  const said = extraction.party.name;
  if (said !== null) {
    if (records.customer && matching.customer) flags.push(...matchFlags(matching.customer, 'customer', null, said));
    else flags.push({ code: 'customer_not_matched', line: null, said });
    if (extraction.party.confidence < LOW_CONFIDENCE) flags.push({ code: 'low_confidence', line: null, said });
  }

  const lines = extraction.items.slice(0, MAX_LINES).map((x, line) => {
    const match = matching.items[line] ?? null;
    const item = match ? records.items.get(match.id) : undefined;
    const unitSaid = unitOf(x.unit);
    if (item && match) flags.push(...matchFlags(match, 'item', line, x.name));
    else flags.push({ code: 'item_not_matched', line, said: x.name });
    if (item && unitSaid !== null && unitSaid !== item.unit) flags.push({ code: 'unit_differs', line, said: x.unit });
    if (x.confidence < LOW_CONFIDENCE) flags.push({ code: 'low_confidence', line, said: x.name });

    // The list's price is for the list's unit: used only when no price was said and the unit is the same.
    const listPrice = item && (unitSaid === null || unitSaid === item.unit) ? item.ratePaise : null;
    const ratePaise = x.rate !== null ? paise(x.rate) : listPrice;
    if (ratePaise === null) flags.push({ code: 'no_rate', line, said: null });
    const discountPaise = x.discount === null ? 0 : paise(x.discount);
    return {
      itemId: item?.id ?? null,
      name: (item?.name ?? x.name).trim().slice(0, 100),
      hsnSac: item?.hsnSac ?? null,
      unit: unitSaid ?? item?.unit ?? 'PCS',
      qty: Math.max(1, Math.round(x.quantity * 1000)),
      ratePaise: ratePaise ?? 0,
      rateIncludesTax: item?.rateIncludesTax ?? true,
      gstRate: item?.gstRate ?? 0,
      discount: discountPaise > 0 ? { kind: 'amount' as const, value: discountPaise } : null,
    };
  });

  return {
    input: {
      customerId: records.customer?.id ?? null,
      dueDate,
      notes: extraction.notes?.trim().slice(0, 500) || null,
      lines,
    },
    flags,
  };
}

/** A total the owner said that differs from the bill's by more than a rupee (rounding) is flagged. */
export function totalFlag(extraction: Extraction, totalPaise: number): CaptureFlag[] {
  const stated = extraction.statedTotal;
  if (stated === null || Math.abs(paise(stated) - totalPaise) <= 100) return [];
  return [{ code: 'total_differs', line: null, said: String(stated) }];
}
