import type { Unit } from '../../data/masters.js';
import { Extraction, LOW_CONFIDENCE, type ExtractionItem } from '../extraction.js';
import { matchName, SURE_MATCH, type Candidate, type Match } from '../ledger/match.js';
import { latinDigits, scriptsOf } from '../script.js';
import {
  AND_WORDS,
  DISCOUNT_WORDS,
  EACH_WORDS,
  FILLER_WORDS,
  FOR_AFTER,
  FOR_AFTER_PAIRS,
  FOR_BEFORE,
  HINDI_LATIN_HINTS,
  MULTIPLIERS,
  NUMBER_WORDS,
  PER_WORDS,
  PRICE_WORDS,
  TELUGU_FOR_SUFFIXES,
  TELUGU_LATIN_HINTS,
  TOTAL_WORDS,
  UNIT_BY_WORD,
} from './words.js';

/** An item to match against, with what the parser needs to tell a rate from a line amount. */
export type ItemCandidate = Candidate & { unit: Unit; ratePaise: number };

export type ParseInput = {
  text: string;
  intent: 'sale' | 'expense';
  customers: readonly Candidate[];
  items: readonly ItemCandidate[];
};

export type ParseResult = {
  extraction: Extraction;
  /** Every piece was read with confidence (D17); otherwise the AI router takes the capture. */
  sure: boolean;
  party: Match | null;
  /** The matched item for each extracted item, in the same order. */
  matches: (Match | null)[];
  /** Why the parser is not sure, for the agent run record. */
  unsure: string[];
};

type Element =
  | { kind: 'number'; value: number }
  | { kind: 'price' }
  | { kind: 'per' }
  | { kind: 'each' }
  | { kind: 'unit'; unit: Unit }
  | { kind: 'total' }
  | { kind: 'discount' }
  | { kind: 'word'; text: string };

/** Units that convert into each other, to compare a spoken quantity with the item's price unit. */
const CONVERSIONS: Partial<Record<Unit, Partial<Record<Unit, number>>>> = {
  GMS: { KGS: 0.001 },
  KGS: { GMS: 1000, QTL: 0.01 },
  QTL: { KGS: 100 },
  MLT: { LTR: 0.001 },
  LTR: { MLT: 1000 },
  DOZ: { PCS: 12 },
  PCS: { DOZ: 1 / 12 },
};

function convert(quantity: number, from: Unit, to: Unit): number | null {
  if (from === to) return quantity;
  const factor = CONVERSIONS[from]?.[to];
  return factor === undefined ? null : quantity * factor;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const lower = (token: string) => token.toLowerCase();

/** Splits the text into pieces (one item or the customer each) of plain tokens. */
function pieces(text: string): string[][] {
  const spaced = latinDigits(text)
    .normalize('NFC')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1') // 1,200 → 1200
    .replace(/\b(rs)\.(?=\s*\d)/gi, '$1 ')
    .replace(/([₹@/×+&])/g, ' $1 ')
    .replace(/(\d)(?=[^\d\s.])/g, '$1 ')
    .replace(/([^\d\s.])(?=\d)/g, '$1 ');
  return spaced
    .split(/[\n;,\u0964|]+/)
    .flatMap((line) => {
      const groups: string[][] = [[]];
      for (const token of line.split(/\s+/).filter(Boolean)) {
        if (AND_WORDS.has(lower(token))) groups.push([]);
        else groups[groups.length - 1]!.push(token);
      }
      return groups;
    })
    .filter((group) => group.length > 0);
}

/** Reads the number starting at tokens[i]: digits, or number words ("do sau pachaas" = 250). */
function readNumber(tokens: readonly string[], i: number): { value: number; next: number } | null {
  let total = 0;
  let current = 0;
  let j = i;
  let seen = false;
  const first = tokens[j];
  if (first !== undefined && /^\d+(\.\d+)?$/.test(first)) {
    current = Number(first);
    seen = true;
    j++;
  }
  for (; j < tokens.length; j++) {
    const word = lower(tokens[j]!);
    const value = NUMBER_WORDS.get(word);
    const multiplier = MULTIPLIERS.get(word);
    if (value !== undefined) current += value;
    else if (multiplier !== undefined && seen) {
      current = (current || 1) * multiplier;
      if (multiplier >= 1000) {
        total += current;
        current = 0;
      }
    } else break;
    seen = true;
  }
  return seen ? { value: total + current, next: j } : null;
}

function elements(tokens: readonly string[]): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < tokens.length; ) {
    const number = readNumber(tokens, i);
    if (number) {
      out.push({ kind: 'number', value: number.value });
      i = number.next;
      continue;
    }
    const token = tokens[i]!;
    const word = lower(token);
    const unit = UNIT_BY_WORD.get(word);
    if (PRICE_WORDS.has(word)) out.push({ kind: 'price' });
    else if (PER_WORDS.has(word)) out.push({ kind: 'per' });
    else if (EACH_WORDS.has(word)) out.push({ kind: 'each' });
    else if (unit) out.push({ kind: 'unit', unit });
    else if (TOTAL_WORDS.has(word)) out.push({ kind: 'total' });
    else if (DISCOUNT_WORDS.has(word)) out.push({ kind: 'discount' });
    else if (!FILLER_WORDS.has(word)) out.push({ kind: 'word', text: token });
    i++;
  }
  return out;
}

const wordsOf = (list: readonly Element[]) =>
  list.flatMap((e) => (e.kind === 'word' ? [e.text] : [])).join(' ');

/** The customer named in a piece, and the rest of the piece. */
type NamedParty = { name: string; rest: string[] };

function takeParty(tokens: readonly string[]): NamedParty | null {
  const plain = tokens.map(lower);
  const isNumberAt = (i: number) => readNumber(tokens, i) !== null;
  // "for Ravi 2 kg rice", "customer: Ravi"
  if (FOR_BEFORE.has(plain[0] ?? '')) {
    let end = 1;
    while (end < tokens.length && !isNumberAt(end) && !UNIT_BY_WORD.has(plain[end]!) && plain[end] !== ':') end++;
    const name = tokens.slice(1, end).join(' ');
    if (name) return { name, rest: tokens.slice(plain[end] === ':' ? end + 1 : end) };
  }
  // "Ravi ko …", "रवि को …", "Ravi ke liye …"
  for (let i = 1; i < tokens.length; i++) {
    const pair = FOR_AFTER_PAIRS.some(([a, b]) => plain[i] === a && plain[i + 1] === b);
    if (!FOR_AFTER.has(plain[i]!) && !pair) continue;
    const before = tokens.slice(0, i);
    if (before.some((_, k) => isNumberAt(k))) break;
    return { name: before.join(' '), rest: tokens.slice(i + (pair ? 2 : 1)) };
  }
  // "రవికి …"
  const first = tokens[0] ?? '';
  const suffix = TELUGU_FOR_SUFFIXES.find((s) => first.endsWith(s) && first.length > s.length + 1);
  if (suffix && tokens.length > 1) return { name: first.slice(0, -suffix.length), rest: tokens.slice(1) };
  return null;
}

function languageOf(text: string): Extraction['language'] {
  const scripts = scriptsOf(text);
  if (scripts.has('devanagari') && scripts.has('telugu')) return 'mixed';
  if (scripts.has('devanagari')) return 'hi';
  if (scripts.has('telugu')) return 'te';
  const words = text.toLowerCase().split(/[^a-z]+/);
  const hindi = words.some((w) => HINDI_LATIN_HINTS.has(w));
  const telugu = words.some((w) => TELUGU_LATIN_HINTS.has(w));
  if (hindi && telugu) return 'mixed';
  return hindi ? 'hi' : telugu ? 'te' : 'en';
}

type ItemRead = { item: ExtractionItem; match: Match | null; unsure: string[] };

/** One item from the elements of one piece. */
function readItem(list: readonly Element[], items: readonly ItemCandidate[]): ItemRead {
  const unsure: string[] = [];
  const numbers = list.flatMap((e, index) => (e.kind === 'number' ? [index] : []));
  const isPrice = (index: number) => list[index - 1]?.kind === 'price' || list[index + 1]?.kind === 'price';
  let priceAt = numbers.find(isPrice);
  const marked = priceAt !== undefined;
  const followedByUnit = (index: number) => list[index + 1]?.kind === 'unit';
  const quantityAt = numbers.find((n) => n !== priceAt && followedByUnit(n)) ?? numbers.find((n) => n !== priceAt);
  if (priceAt === undefined) priceAt = numbers.find((n) => n !== quantityAt);
  const leftover = numbers.filter((n) => n !== priceAt && n !== quantityAt);
  if (leftover.length > 0) unsure.push('numbers left over');
  if (list.some((e) => e.kind === 'discount')) unsure.push('discount');

  const number = (index: number | undefined) => {
    const e = index === undefined ? undefined : list[index];
    return e?.kind === 'number' ? e.value : null;
  };
  const said = number(quantityAt);
  const price = number(priceAt);
  // A unit after the price ("₹60/kg", "60 per kg", "60 rupaye kilo") is the rate's unit, not the quantity's.
  let afterPrice = priceAt === undefined ? -1 : list[priceAt + 1]?.kind === 'price' ? priceAt + 2 : priceAt + 1;
  if (list[afterPrice]?.kind === 'per') afterPrice++;
  const rateUnitElement = priceAt === undefined ? undefined : list[afterPrice];
  const priceUnit = rateUnitElement?.kind === 'unit' ? rateUnitElement.unit : null;
  const quantityUnit = quantityAt !== undefined && followedByUnit(quantityAt) ? list[quantityAt + 1] : undefined;
  const otherUnit = list.find((e, index) => e.kind === 'unit' && !(priceUnit !== null && index === afterPrice));
  const unitElement = quantityUnit ?? otherUnit;
  const spokenUnit = unitElement?.kind === 'unit' ? unitElement.unit : null;
  const perUnit = list.some((e) => e.kind === 'per') || priceUnit !== null;
  const each = list.some((e) => e.kind === 'each');

  const name = wordsOf(list);
  const match = name ? matchName(name, items) : null;
  const master = match ? items.find((i) => i.id === match.id) : undefined;

  let confidence = 0.95;
  let quantity = said ?? 0;
  if (quantity <= 0) {
    quantity = 1;
    confidence = Math.min(confidence, 0.5);
    unsure.push('no quantity');
  }
  if (spokenUnit === null) confidence = Math.min(confidence, 0.85);
  // Quantity and rate are given in the item's own unit, so "500 ml doodh" on a per-litre item is 0.5 litre
  // (no rounding of a per-ml rate); without an item, in the rate's unit, else as said.
  let unit = master?.unit ?? priceUnit ?? spokenUnit;
  if (spokenUnit !== null && unit !== null) {
    const converted = convert(quantity, spokenUnit, unit);
    if (converted === null) {
      confidence = Math.min(confidence, 0.6);
      unsure.push('unit does not fit the item');
      unit = spokenUnit;
    } else quantity = Math.round(converted * 1000) / 1000; // quantities are thousandths of the unit
  }
  /** The price for one unit of `unit`, given the price for one `per`. */
  const perOne = (amount: number, per: Unit | null) => {
    if (per === null || unit === null) return amount;
    const size = convert(1, per, unit);
    if (size !== null) return round2(amount / size);
    unsure.push('unit does not fit the item');
    confidence = Math.min(confidence, 0.6);
    return amount;
  };

  let rate: number | null = null;
  if (price === null) confidence = Math.min(confidence, 0.85);
  else if (perUnit) rate = perOne(price, priceUnit ?? spokenUnit);
  else if (each) rate = price;
  else if (quantity === 1) rate = price;
  else {
    const masterRate = master ? master.ratePaise / 100 : null;
    const near = (a: number, b: number) => Math.abs(a - b) <= 0.1 * b;
    if (masterRate !== null && masterRate > 0 && near(price, masterRate)) {
      rate = price;
      confidence = Math.min(confidence, 0.9);
    } else if (masterRate !== null && masterRate > 0 && near(price, quantity * masterRate)) {
      rate = round2(price / quantity);
      confidence = Math.min(confidence, 0.85);
    } else {
      rate = price;
      confidence = Math.min(confidence, 0.6);
      unsure.push(marked ? 'rate or line amount unclear' : 'unmarked price unclear');
    }
  }

  if (!name) {
    confidence = Math.min(confidence, 0.4);
    unsure.push('item without a name');
  } else if (!match) {
    confidence = Math.min(confidence, 0.5);
    unsure.push('item not in the list');
  } else {
    confidence *= match.score;
    if (match.score < SURE_MATCH) unsure.push('item match is low');
  }
  confidence = round2(confidence);
  if (confidence < LOW_CONFIDENCE && unsure.length === 0) unsure.push('low confidence');

  return {
    item: { name: name || '?', quantity, unit, rate, discount: null, confidence },
    match,
    unsure,
  };
}

/**
 * Our own bill parser (D17): reads "2 kg rice 60", "do kilo chawal saath rupaye", "రవికి 2 కిలో బియ్యం" and the like
 * without any model. Pure: same text and lists, same result.
 */
export function parseBill(input: ParseInput): ParseResult {
  const unsure: string[] = [];
  let partyName: string | null = null;
  let party: Match | null = null;
  let partyConfidence = 0.9;
  let statedTotal: number | null = null;
  const reads: ItemRead[] = [];

  for (const tokens of pieces(input.text)) {
    let list = elements(tokens);
    const totalAt = list.findIndex((e) => e.kind === 'total');
    if (totalAt >= 0) {
      const amount = list.slice(totalAt + 1).find((e) => e.kind === 'number');
      if (amount?.kind === 'number') statedTotal = amount.value;
      list = list.slice(0, totalAt);
      if (list.length === 0) continue;
    }

    const named: NamedParty | null = partyName === null ? takeParty(tokens) : null;
    if (named) {
      partyName = named.name;
      party = matchName(named.name, input.customers);
      partyConfidence = party ? 0.95 * party.score : 0.6;
      if (named.rest.length === 0) continue;
      list = elements(named.rest);
    } else if (partyName === null && list.every((e) => e.kind === 'word')) {
      // A piece that is only a name: the customer, if it is one of theirs and not an item.
      const name = wordsOf(list);
      const asCustomer = matchName(name, input.customers);
      const asItem = matchName(name, input.items);
      if (asCustomer && asCustomer.score >= SURE_MATCH && (!asItem || asItem.score < asCustomer.score)) {
        partyName = name;
        party = asCustomer;
        partyConfidence = 0.9 * asCustomer.score;
        continue;
      }
    }
    reads.push(readItem(list, input.items));
  }

  if (reads.length === 0) unsure.push('no items');
  if (partyName !== null && (!party || party.score < SURE_MATCH)) unsure.push('customer not matched');
  for (const read of reads) unsure.push(...read.unsure);

  const extraction = Extraction.parse({
    intent: input.intent,
    language: languageOf(input.text),
    party: { name: partyName, confidence: round2(partyConfidence) },
    items: reads.map((r) => r.item),
    statedTotal,
    notes: null,
  });
  return {
    extraction,
    sure: unsure.length === 0,
    party,
    matches: reads.map((r) => r.match),
    unsure: [...new Set(unsure)],
  };
}
