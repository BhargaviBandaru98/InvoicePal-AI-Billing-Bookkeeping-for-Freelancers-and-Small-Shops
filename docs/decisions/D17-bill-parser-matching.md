# D17 · Our own bill parser and name matching

**Decision (2026-12-11):**
- **Parser first, AI only when unsure (D3, step 0).** `services/api/src/agents/extractor/parser.ts` reads a typed line
  or a transcript with fixed rules, no model and no library, and returns the same `Extraction` schema the AI must
  return (requirements, section 7), plus `sure`. Only a capture the parser is not sure of goes to the AI router.
- **What it reads.** English, Hindi and Telugu, in their own scripts or in Latin letters ("do kilo chawal sathh
  rupaye"); digits in Latin, Devanagari or Telugu; common number words (1 to 20, the tens, hundred, half, dedh,
  dhai and the Telugu ones). Items are split at new lines, commas, "and", "aur", "और", "మరియు" and "ఇంకా". In each
  piece: a quantity, a unit word (kg, kilo, किलो, కిలో, litre, packet, dozen …, mapped to the D12 unit codes), a
  price marked by ₹, rs, rupees, rupaye, रुपये, రూపాయలు or @, and the words left are the item name. The customer is
  read from "for X", "X ko", "X के लिए", "X को", "Xకి" / "Xకు", or a piece that is only a known customer's name.
  "total", "kul", "कुल" or "మొత్తం" followed by an amount is the stated total.
- **Units.** Quantity and rate are given in the matched item's own unit: "500 ml" of a per-litre item is 0.5 litre,
  "250 g … ₹44/kg" is 0.25 kg at ₹44 (g/kg/quintal, ml/litre and pieces/dozen convert). A unit that cannot be the
  item's (litres of rice) makes the parser unsure. No unit said → the item's unit, at lower confidence.
- **Rate or line amount.** A price with "per", "/", "har" or a unit word after it is the rate for that unit; with
  "each" it is the rate for one of the item's own unit (a soap, not a dozen). A bare price after a quantity is
  compared with the matched item's master price: within 10 % of the price → rate; within 10 % of quantity × price →
  line amount, divided by the quantity; neither → taken as the rate with low confidence.
- **Name matching, cheapest first** (`agents/ledger/match.ts`): exact name → saved alias → spelling-tolerant match
  across scripts. For the last, both names are turned into one folded Latin key by our own small transliteration
  of Devanagari and Telugu (चावल, chawal and chaawal all become `caval`), then compared by edit distance. Score
  ≥ 0.85 is a match; 0.70 to 0.85 is a match shown highlighted; below 0.70 is unmatched. Translations such as
  rice = chawal are aliases the owner saves on the item (D12), not guessed.
- **Confidence per field** is fixed by the rule used: explicit quantity, unit and price on a matched item 0.95;
  each guess lowers it (no unit 0.85, price taken from master 0.85, rate-or-amount guessed 0.6, fuzzy match
  scales with the score). Below 0.75 the field is highlighted (FR-1.4).
- **Sure** means every piece became an item with a quantity and a matched name, no number was left over, and
  any customer named was matched; part of a longer name counts as matched and is highlighted (D24). Otherwise the AI router takes the capture (with the parser's result discarded),
  and if no AI is available the owner finishes by hand from the parser's partial draft.

**Why:** free AI quota is small (section 7's capacity plan), and most counter bills are a few short lines the
code can read for free, instantly and the same way every time. Fixed rules are testable and explainable to the
owner. No transliteration or fuzzy-matching library: the scripts needed are two, and a small table is easier to
check than a dependency.

**Open:** the word lists and thresholds are first guesses; the Phase 3 eval on real bills and voice notes tunes
them. Hindi and Telugu word lists need the native-speaker review.
