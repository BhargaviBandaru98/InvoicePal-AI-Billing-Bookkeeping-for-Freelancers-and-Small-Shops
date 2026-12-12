import { PHONE } from '../../ai/mask.js';
import type { Unit } from '../../data/masters.js';
import { Extraction, LOW_CONFIDENCE, type ExtractionItem } from '../extraction.js';
import { matchName, readRight, type Candidate, type Match } from '../ledger/match.js';
import { latinDigits, scriptsOf } from '../script.js';
import { convert } from '../units.js';
import {
  AND_WORDS,
  DISCOUNT_WORDS,
  EACH_WORDS,
  FILLER_WORDS,
  FOR_AFTER,
  FOR_AFTER_PAIRS,
  FOR_BEFORE,
  HINDI_LATIN_HINTS,
  HONORIFICS,
  MULTIPLIERS,
  NUMBER_WORDS,
  PER_WORDS,
  PRICE_WORDS,
  QUARTER_WORDS,
  TELUGU_FOR_AFTER,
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
  | { kind: 'price'; marks: 'next' | 'previous' | 'either' }
  | { kind: 'per' }
  | { kind: 'each' }
  | { kind: 'unit'; unit: Unit; text: string }
  | { kind: 'total' }
  | { kind: 'discount' }
  | { kind: 'word'; text: string };

const round2 = (n: number) => Math.round(n * 100) / 100;
const lower = (token: string) => token.toLowerCase();

/** Splits the text into pieces (one item or the customer each) of plain tokens. */
function pieces(text: string): string[][] {
  const spaced = latinDigits(text)
    .normalize('NFC')
    .replace(/[\u200B-\u200D]/g, '') // joiners inside Telugu and Hindi words (రమేష్‌కు)
    .replace(PHONE, ' ') // a phone number is never a quantity or a price
    .replace(/\band a half\b/gi, 'half') // "one and a half" is 1 + 0.5, not two items
    .replace(/:/g, ' : ')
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
  if (!seen && QUARTER_WORDS.has(lower(first ?? '')) && UNIT_BY_WORD.has(lower(tokens[j + 1] ?? ''))) return { value: 0.25, next: j + 1 };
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

/** Every number said or written in the text, to check an amount a model read in it (D31). */
export function numbersIn(text: string): number[] {
  return pieces(text).flatMap((tokens) => {
    const found: number[] = [];
    for (let i = 0; i < tokens.length; ) {
      const number = readNumber(tokens, i);
      if (number) found.push(number.value);
      i = number?.next ?? i + 1;
    }
    return found;
  });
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
    const marks = PRICE_WORDS.get(word);
    if (marks) out.push({ kind: 'price', marks });
    else if (PER_WORDS.has(word)) out.push({ kind: 'per' });
    else if (EACH_WORDS.has(word)) out.push({ kind: 'each' });
    else if (unit) out.push({ kind: 'unit', unit, text: token });
    else if (TOTAL_WORDS.has(word)) out.push({ kind: 'total' });
    else if (DISCOUNT_WORDS.has(word)) out.push({ kind: 'discount' });
    else if (!FILLER_WORDS.has(word)) out.push({ kind: 'word', text: token });
    i++;
  }
  return out;
}

const wordsOf = (list: readonly Element[]) =>
  list.flatMap((e) => (e.kind === 'word' ? [e.text] : [])).join(' ');
/** With the unit words too, for names that have one: "water bottle", "curd packets". */
const wordsAndUnitsOf = (list: readonly Element[]) =>
  list.flatMap((e) => (e.kind === 'word' || e.kind === 'unit' ? [e.text] : [])).join(' ');

/** The customer named in a piece, and the rest of the piece. */
type NamedParty = { name: string; rest: string[] };

const isPlainWord = (token: string) => {
  const word = lower(token);
  return !UNIT_BY_WORD.has(word) && !PRICE_WORDS.has(word) && !PER_WORDS.has(word) && !EACH_WORDS.has(word) && word !== ':' && word !== '-';
};

/** Most words a customer's name has when no "for" or "ko" marks where it ends. */
const MAX_NAME_WORDS = 3;

function takeParty(all: readonly string[], lists: Pick<ParseInput, 'customers' | 'items'>): NamedParty | null {
  // "Bill for Ravi", "Irfan bhai ko": words around a name that are not part of it.
  const skip = all.findIndex((t) => !FILLER_WORDS.has(lower(t)));
  const tokens = all.slice(Math.max(skip, 0)).filter((t) => !HONORIFICS.has(lower(t)));
  const plain = tokens.map(lower);
  const isNumberAt = (i: number) => readNumber(tokens, i) !== null;
  /** One of the shop's customers, and not also a word of an item's name ("Lakshmi Rice"). */
  const isCustomer = (name: string) => {
    const match = matchName(name, lists.customers);
    return match !== null && readRight(match) && matchName(name, lists.items) === null;
  };

  // "for Ravi 2 kg rice", "customer: Ravi"
  if (FOR_BEFORE.has(plain[0] ?? '')) {
    const start = plain[1] === ':' ? 2 : 1;
    let end = start;
    while (end < tokens.length && !isNumberAt(end) && !UNIT_BY_WORD.has(plain[end]!) && plain[end] !== ':') end++;
    const name = tokens.slice(start, end).join(' ');
    if (name) return { name, rest: tokens.slice(plain[end] === ':' ? end + 1 : end) };
  }
  // "Ravi ko …", "रवि को …", "Ravi ke liye …", and in Telugu "Ravi ki …"
  for (let i = 1; i < tokens.length; i++) {
    const pair = FOR_AFTER_PAIRS.some(([a, b]) => plain[i] === a && plain[i + 1] === b);
    const telugu = TELUGU_FOR_AFTER.has(plain[i]!);
    if (!FOR_AFTER.has(plain[i]!) && !pair && !telugu) continue;
    const before = tokens.slice(0, i);
    const rest = tokens.slice(i + (pair ? 2 : 1));
    if (!telugu && !before.some((_, k) => isNumberAt(k))) return { name: before.join(' '), rest };
    // After the items ("… ek kilo ghee Sita ko") or with "ki": only a name on the shop's list.
    for (let from = Math.max(0, i - MAX_NAME_WORDS); from < i; from++) {
      const name = tokens.slice(from, i).join(' ');
      if (isCustomer(name)) return { name, rest: [...tokens.slice(0, from), ...rest] };
    }
  }
  // "రవికి …", "సీతా రెడ్డికి …"
  for (let i = 0; i < Math.min(tokens.length - 1, MAX_NAME_WORDS) && !isNumberAt(i); i++) {
    const word = tokens[i]!;
    const suffix = TELUGU_FOR_SUFFIXES.find((s) => word.endsWith(s) && word.length > s.length + 1);
    if (!suffix) continue;
    const name = [...tokens.slice(0, i), word.slice(0, -suffix.length)].join(' ');
    if (i === 0 || isCustomer(name)) return { name, rest: tokens.slice(i + 1) };
  }
  // "… for Ravi" after the items: only a name on the shop's list.
  for (let i = 1; i < tokens.length - 1; i++) {
    if (!FOR_BEFORE.has(plain[i]!)) continue;
    const name = tokens.slice(i + 1, i + 1 + MAX_NAME_WORDS).join(' ');
    if (isCustomer(name)) return { name, rest: [...tokens.slice(0, i), ...tokens.slice(i + 1 + MAX_NAME_WORDS)] };
  }
  // No word marks the name: "Ravi Kumar 2 kg rice", "1 dozen eggs 84 Irfan". The longest name at either end.
  for (let size = Math.min(MAX_NAME_WORDS, tokens.length - 1); size > 0; size--) {
    for (const from of [0, tokens.length - size]) {
      const words = tokens.slice(from, from + size);
      if (words.some((t, k) => !isPlainWord(t) || isNumberAt(from + k))) continue;
      if (isCustomer(words.join(' '))) return { name: words.join(' '), rest: [...tokens.slice(0, from), ...tokens.slice(from + size)] };
    }
  }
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
  const followedByUnit = (index: number) => list[index + 1]?.kind === 'unit';
  const isNumber = (index: number) => list[index]?.kind === 'number';
  let priceAt: number | undefined;
  list.forEach((e, index) => {
    if (e.kind !== 'price' || priceAt !== undefined) return;
    // "3 rs 35": the number after "rs" is the money, unless it has a unit of its own ("60 rs 2 kg").
    const next = isNumber(index + 1) && !(e.marks === 'either' && followedByUnit(index + 1) && isNumber(index - 1));
    const previous = e.marks !== 'next' && isNumber(index - 1);
    if (e.marks === 'previous' ? !previous && next : next) priceAt = index + 1;
    else if (previous) priceAt = index - 1;
  });
  const marked = priceAt !== undefined;
  // "kilo sugar 45", "dozen eggs 84 rupees": one of a unit said first, so the number is its price, not 45 kilos.
  const firstNumber = numbers[0] ?? list.length;
  const oneOf =
    numbers.filter((n) => n !== priceAt).length === (marked ? 0 : Math.min(numbers.length, 1)) &&
    !(numbers.length > 0 && followedByUnit(firstNumber) && !marked) &&
    list.some((e, index) => e.kind === 'unit' && index < firstNumber && list[index + 1]?.kind === 'word');
  if (oneOf && priceAt === undefined) priceAt = numbers[0];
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
  const quantityUnit = quantityAt !== undefined && followedByUnit(quantityAt) ? list[quantityAt + 1] : undefined;
  // "5 kilola chakkera kilo 44": a second unit right before the price is also the rate's.
  if (priceAt !== undefined && list[afterPrice]?.kind !== 'unit' && quantityUnit) {
    const before = list[priceAt - 1]?.kind === 'price' ? priceAt - 2 : priceAt - 1;
    if (list[before]?.kind === 'unit' && list[before] !== quantityUnit) afterPrice = before;
  }
  const rateUnitElement = priceAt === undefined ? undefined : list[afterPrice];
  const priceUnit = rateUnitElement?.kind === 'unit' ? rateUnitElement.unit : null;
  const otherUnit = list.find((e, index) => e.kind === 'unit' && !(priceUnit !== null && index === afterPrice));
  const unitElement = quantityUnit ?? otherUnit;
  const spokenUnit = unitElement?.kind === 'unit' ? unitElement.unit : null;
  const perUnit = list.some((e) => e.kind === 'per') || priceUnit !== null;
  const each = list.some((e) => e.kind === 'each');

  let name = wordsOf(list);
  let match = name ? matchName(name, items) : null;
  const longer = wordsAndUnitsOf(list);
  const longerMatch = longer === name ? null : matchName(longer, items);
  if (longerMatch && longerMatch.score > (match?.score ?? 0)) {
    name = longer;
    match = longerMatch;
  }
  const master = match ? items.find((i) => i.id === match.id) : undefined;

  let confidence = 0.95;
  let quantity = said ?? (oneOf ? 1 : 0);
  if (said === null && oneOf) confidence = 0.85;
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
    if (!readRight(match)) unsure.push('item match is low');
    if (confidence < LOW_CONFIDENCE && unsure.length === 0) unsure.push('low confidence');
    confidence *= match.score;
  }
  confidence = round2(confidence);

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

    if (partyName === null && list.length > 0 && list.every((e) => e.kind === 'word')) {
      // A piece that is only a name: the customer, if it is one of theirs and not an item.
      const name = wordsOf(list);
      const asCustomer = matchName(name, input.customers);
      const asItem = matchName(name, input.items);
      if (asCustomer && readRight(asCustomer) && (!asItem || asItem.score < asCustomer.score)) {
        partyName = name;
        party = asCustomer;
        partyConfidence = 0.9 * asCustomer.score;
        continue;
      }
    }
    const named: NamedParty | null = partyName === null ? takeParty(tokens, input) : null;
    if (named) {
      partyName = named.name;
      party = matchName(named.name, input.customers);
      partyConfidence = party ? 0.95 * party.score : 0.6;
      if (named.rest.length === 0) continue;
      list = elements(named.rest);
    }
    // Only words that say nothing ("call" before a phone number): not an item.
    if (list.length > 0) reads.push(readItem(list, input.items));
  }

  if (reads.length === 0) unsure.push('no items');
  if (partyName !== null && (!party || !readRight(party))) unsure.push('customer not matched');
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
