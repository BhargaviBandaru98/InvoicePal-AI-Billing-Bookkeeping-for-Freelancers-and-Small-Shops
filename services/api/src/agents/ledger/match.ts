import { HONORIFICS } from '../extractor/words.js';
import { foldKey } from '../script.js';

/** A customer or item to match against: its main name first, then its saved aliases. */
export type Candidate = { id: string; names: string[] };

export type MatchHow = 'exact' | 'alias' | 'spelling' | 'part';
export type Match = { id: string; score: number; how: MatchHow };

/** At or above: a match. From LOW_MATCH up to it: a match shown highlighted. Below LOW_MATCH: unmatched (D17). */
export const SURE_MATCH = 0.85;
export const LOW_MATCH = 0.7;
/** Some words of a longer name: matched, but highlighted. */
const PART_MATCH = 0.8;

/**
 * Whether the name itself was read right, so asking a model to read the bill again would not help (D24): a sure
 * match, or whole words of a longer name ("Ravi" for "Ravi Kumar"), which the draft highlights for the owner.
 */
export const readRight = (match: Match): boolean => match.score >= SURE_MATCH || match.how === 'part';

/** Edit distance (insert, delete, change one letter). */
function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const change = a[i - 1] === b[j - 1] ? 0 : 1;
      current.push(Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + change));
    }
    previous = current;
  }
  return previous[b.length]!;
}

/** 1 for the same key, falling with each letter that differs. */
export function similarity(a: string, b: string): number {
  if (a === '' || b === '') return 0;
  return 1 - distance(a, b) / Math.max(a.length, b.length);
}

const words = (text: string) => text.split(/\s+/).map(foldKey).filter(Boolean);

/** Whether the spoken words are some of a longer name's: "surf excel" of "Surf Excel 1kg", "notebooks" of "Notebook 200 pages". */
function isPart(spoken: string[], name: string[]): boolean {
  return spoken.length > 0 && spoken.length < name.length && spoken.every((s) => name.some((n) => similarity(s, n) >= SURE_MATCH));
}

/** How well one spoken name fits one candidate, and why. */
function score(spoken: string, candidate: Candidate): { score: number; how: MatchHow } {
  const plain = spoken.trim().toLowerCase();
  const key = foldKey(spoken);
  let best: { score: number; how: MatchHow } = { score: 0, how: 'spelling' };
  candidate.names.forEach((name, index) => {
    if (name.trim().toLowerCase() === plain) {
      best = { score: 1, how: index === 0 ? 'exact' : 'alias' };
      return;
    }
    // Same key: the same name in another script or spelling; a hair below an exact match.
    const spelled = key === foldKey(name) ? 0.97 : similarity(key, foldKey(name));
    if (spelled > best.score) best = { score: spelled, how: 'spelling' };
    // "Ravi" for "Ravi Kumar", "rice" for "Sona Masoori Rice": a highlighted match.
    if (best.score < PART_MATCH && isPart(words(spoken), words(name))) {
      best = { score: PART_MATCH, how: 'part' };
    }
  });
  return best;
}

/**
 * The candidate a spoken or written name means, cheapest rule first (D17), or null when nothing reaches LOW_MATCH.
 * Two candidates that fit almost equally well are ambiguous: the better one is returned, highlighted.
 */
export function matchName(spoken: string, candidates: readonly Candidate[]): Match | null {
  if (foldKey(spoken) === '') return null;
  const ranked = candidates
    .map((candidate) => ({ id: candidate.id, ...score(spoken, candidate) }))
    .filter((m) => m.score >= LOW_MATCH)
    .sort((a, b) => b.score - a.score);
  const [first, second] = ranked;
  if (!first) return null;
  if (second && first.score - second.score < 0.05) return { ...first, score: Math.min(first.score, LOW_MATCH) };
  return first;
}

/** A customer's name as said, without words of respect: "Irfan bhai", "Anjali ji", "రవి గారు". */
export const matchCustomer = (spoken: string, customers: readonly Candidate[]): Match | null =>
  matchName(spoken.split(/\s+/).filter((word) => !HONORIFICS.has(word.toLowerCase())).join(' '), customers);
