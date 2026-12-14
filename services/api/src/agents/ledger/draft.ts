import { z } from 'zod';
import type { CaptureFlag } from '../../data/captures.js';
import { UNITS, type CustomerRecord, type ItemRecord, type Unit } from '../../data/masters.js';
import type { DraftInput } from '../../domain/draft.js';
import { MAX_LINES } from '../../domain/invoice.js';
import { LOW_CONFIDENCE, type Extraction } from '../extraction.js';
import { convert } from '../units.js';
import { UNIT_BY_WORD } from '../extractor/words.js';
import { matchCustomer, matchName, SURE_MATCH, type Candidate } from './match.js';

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
    customer: name === null ? null : matchCustomer(name, customers),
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

/** Within 10 % of the shop's own price (D17). */
const nearPrice = (rate: number, listRate: number) => listRate > 0 && Math.abs(rate - listRate) <= 0.1 * listRate;

/** Whole rupees this low for a weight in grams are the price of one gram, when the shop has no price to compare with. */
const GRAM_PRICE_MAX = 5;

/** Whether a price said with grams or millilitres is of one of them, rather than of the line. */
function perSmallUnit(rate: number, size: number, quantity: number, listRate: number): boolean {
  if (rate <= 0) return false;
  if (listRate === 0) return rate <= GRAM_PRICE_MAX;
  const distance = (perUnit: number) => Math.abs(Math.log(perUnit / listRate));
  return distance(rate / size) < distance(rate / quantity);
}

/** Weights and volumes are priced by the kilo and litre, so an item not in the list is put on the bill in them. */
const BIG_UNIT: Partial<Record<Unit, Unit>> = { GMS: 'KGS', MLT: 'LTR' };

/**
 * A reading's quantity and rate (rupees) in the item's own unit: "1 dozen eggs 84" is 12 pieces at ₹7, and no price
 * of a gram is rounded to a whole paisa. null when the units cannot be compared (litres of rice).
 */
export function inItemUnit(
  x: { quantity: number; rate: number | null },
  unitSaid: Unit | null,
  item: { unit: Unit; ratePaise: number },
): { quantity: number; rate: number | null; lineAmount: number | null } | null {
  const size = unitSaid === null ? 1 : convert(1, unitSaid, item.unit);
  if (size === null) return null;
  const quantity = x.quantity * size;
  if (x.rate === null) return { quantity, rate: null, lineAmount: null };
  const listRate = item.ratePaise / 100;
  // "250 g ghee 620": the price of a kilo, or of the whole line. A model may also work out the price of one gram from
  // "500 g badam 200 rupees" and answer 0.40 (D24).
  const rate =
    size >= 1 ? x.rate / size : nearPrice(x.rate, listRate) ? x.rate : perSmallUnit(x.rate, size, quantity, listRate) ? x.rate / size : x.rate / quantity;
  // The other reading of the price, when the shop's own price says it is the right one: an amount for the whole line.
  const perLine = x.rate / quantity;
  return { quantity, rate, lineAmount: !nearPrice(rate, listRate) && nearPrice(perLine, listRate) ? perLine : null };
}

/** Highlights for one matched name: by a model, or below a sure match. */
function matchFlags(match: NameMatch, kind: 'customer' | 'item', line: number | null, said: string): CaptureFlag[] {
  if (match.how === 'ai') return [{ code: `${kind}_matched_by_ai`, line, said }];
  if (match.score < SURE_MATCH) return [{ code: `${kind}_match_low`, line, said }];
  return [];
}

/**
 * The draft as the owner would give it, from the reading and the matched records (D21). An item in the list gives
 * its name, HSN, GST rate and whether its price includes GST; the line is in its unit, and its price is used when none
 * was said. An item not in the list keeps the name said, GST rate 0 and no HSN, flagged for the owner.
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
    const bigUnit = unitSaid === null ? undefined : BIG_UNIT[unitSaid];
    const priced = item ?? (bigUnit ? { unit: bigUnit, ratePaise: 0 } : null);
    const own = priced ? inItemUnit(x, unitSaid, priced) : null;
    if (item && !own) flags.push({ code: 'unit_differs', line, said: x.unit });
    if (x.confidence < LOW_CONFIDENCE) flags.push({ code: 'low_confidence', line, said: x.name });

    // A price the reader was not sure of, or of an item it did not know, can be the amount for the line (D24).
    const doubtful = x.confidence < LOW_CONFIDENCE || match?.how === 'ai';
    const rate = own ? ((doubtful ? own.lineAmount : null) ?? own.rate) : x.rate;
    // The list's price is for the list's unit: used only when no price was said and the units can be compared.
    const ratePaise = rate !== null ? paise(rate) : item && own ? item.ratePaise : null;
    if (ratePaise === null) flags.push({ code: 'no_rate', line, said: null });
    const discountPaise = x.discount === null ? 0 : paise(x.discount);
    return {
      itemId: item?.id ?? null,
      name: (item?.name ?? x.name).trim().slice(0, 100),
      hsnSac: item?.hsnSac ?? null,
      unit: (own ? priced?.unit : unitSaid) ?? 'PCS',
      qty: Math.max(1, Math.round((own?.quantity ?? x.quantity) * 1000)),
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
