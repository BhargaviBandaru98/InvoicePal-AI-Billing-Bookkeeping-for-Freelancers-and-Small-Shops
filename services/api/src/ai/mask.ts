import { similarity, SURE_MATCH } from '../agents/ledger/match.js';
import { foldKey, latinDigits } from '../agents/script.js';

// Masking (requirements section 7, D19): phone numbers never reach a model, and a provider whose free terms let it use
// our data also gets customer names and GSTINs as placeholders such as [C1]. The reply's placeholders are put back
// with the owner's own words. A name the business has never saved can still get through, which is why such a
// provider is always last.

export type MaskOptions = {
  /** Also hide the business's customer names and GSTINs. */
  names: boolean;
  customerNames: readonly string[];
  /** Words of item names are never taken for a customer's name ("Rice Traders" must not hide "rice"). */
  itemNames: readonly string[];
};

export type Masked = { text: string; restore(value: string): string };

type Kind = 'C' | 'P' | 'G';
type Span = { start: number; end: number; kind: Kind };

export const PHONE = /(?<![\d])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?![\d])/g;
const GSTIN = /(?<![0-9A-Za-z])\d{2}[A-Za-z]{5}\d{4}[A-Za-z][1-9A-Za-z][Zz][0-9A-Za-z](?![0-9A-Za-z])/g;
const WORD = /[\p{L}\p{M}\p{N}]+/gu;
/** A name with a case ending: "Ravi ko", but also "రవికి" and "Ravike" written as one word. */
const MAX_SUFFIX = 3;
const MIN_NAME_PART = 3;

const keysOf = (names: readonly string[]) =>
  new Set(names.flatMap((n) => n.split(/\s+/)).map(foldKey).filter((k) => k.length >= MIN_NAME_PART));

function isNamePart(word: string, nameKeys: ReadonlySet<string>): boolean {
  const key = foldKey(word);
  if (key.length < MIN_NAME_PART) return false;
  for (const name of nameKeys) {
    if (key === name || similarity(key, name) >= SURE_MATCH) return true;
    if (key.startsWith(name) && key.length - name.length <= MAX_SUFFIX) return true;
  }
  return false;
}

function spansOf(text: string, options: MaskOptions): Span[] {
  const spans: Span[] = [];
  // Same length as the text, so positions carry over (each Indian digit is one character, like 0–9).
  const digits = latinDigits(text);
  for (const m of digits.matchAll(PHONE)) spans.push({ start: m.index, end: m.index + m[0].length, kind: 'P' });
  if (!options.names) return spans;
  for (const m of digits.matchAll(GSTIN)) spans.push({ start: m.index, end: m.index + m[0].length, kind: 'G' });

  const itemKeys = keysOf(options.itemNames);
  const nameKeys = new Set([...keysOf(options.customerNames)].filter((k) => !itemKeys.has(k)));
  const taken = (start: number, end: number) => spans.some((s) => start < s.end && end > s.start);
  let previous: Span | null = null;
  for (const m of text.matchAll(WORD)) {
    const start = m.index;
    const end = start + m[0].length;
    if (taken(start, end) || !isNamePart(m[0], nameKeys)) continue;
    // "Ravi Kumar" becomes one placeholder, not two.
    if (previous && /^\s+$/.test(text.slice(previous.end, start))) previous.end = end;
    else spans.push((previous = { start, end, kind: 'C' }));
  }
  return spans.sort((a, b) => a.start - b.start);
}

export function mask(text: string, options: MaskOptions): Masked {
  const originals = new Map<string, string>();
  const placeholders = new Map<string, string>();
  const counts: Record<Kind, number> = { C: 0, P: 0, G: 0 };
  let out = '';
  let at = 0;
  for (const span of spansOf(text, options)) {
    const original = text.slice(span.start, span.end);
    let placeholder = placeholders.get(`${span.kind}:${original}`);
    if (!placeholder) {
      placeholder = `[${span.kind}${++counts[span.kind]}]`;
      placeholders.set(`${span.kind}:${original}`, placeholder);
      originals.set(placeholder, original);
    }
    out += text.slice(at, span.start) + placeholder;
    at = span.end;
  }
  out += text.slice(at);
  return {
    text: out,
    restore: (value) => value.replace(/\[[CPG]\d+\]/g, (p) => originals.get(p) ?? p),
  };
}
