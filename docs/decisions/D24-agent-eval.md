# D24 · The agent eval and its accuracy bars

**Decision (2026-12-12):**
- **Test bills.** `services/api/evals/bills.ts` holds 84 typed sale notes, 28 each in English, Hindi and Telugu (own
  script and Latin letters), for one made-up shop, each with the draft it should become. All are invented. When a real
  bill is read wrongly it is added, without real names or numbers. An expected answer is never changed to fit a result.
- **What is measured.** Each note goes through the worker's own code (`processCapture`) with stores in memory, and the
  draft invoice is compared with the expected one, field by field: customer, item, quantity with unit, rate, discount
  and stated total. "1 dozen at ₹84" and "12 pieces at ₹7" are the same. The report shows, per language, our parser
  alone, each AI provider on the bills our parser is not sure of, and both together, which is what an owner gets.
- **Silent mistakes** are counted apart: a wrong field the owner is not told to check. These matter most.
- **Recorded replies.** `npm run eval:agents` uses the models' replies saved in `evals/recordings/`, found by a hash of
  everything that was sent. So CI needs no key, uses no free quota and gives the same result every time. Change a
  prompt, a schema, a model or a bill and its replies are missing, and the eval fails until
  `npm run eval:agents -- --ask groq,openrouter,gemini` asks again with the keys in `.env`.
- **The bars**, for each language on its own; below any of them the eval fails, and so does CI:
  - bills our parser is sure of: 98 % of fields right and no silent mistake, since no model looks at them again;
  - every bill, with our parser and then each provider: 95 % of fields right and at most 1 % silently wrong.
- **CI runs it on every pull request**, not only when a prompt or schema changes: it takes seconds, and the parser and
  matching code change the result too.

**What the eval changed in the agents:**
- **A price is checked against the shop's own.** Models take "2 litre milk 112" as ₹112 a litre and say they are
  certain. When only the amount per unit is near the list price, the draft uses that and highlights the line.
- **Every line is in the item's own unit**, also when a model read it: 1 dozen eggs is 12 pieces, 250 g is 0.25 kg.
- **The parser is sure of more bills**, so fewer use AI quota: a customer named first, last or with "ki"/"ku",
  Telugu plurals, quarter and one-and-a-half words, "at" and "for" a price. A phone number is never read as a number.
- **Part of a name counts as read** ("Ravi" for Ravi Kumar): no model is asked again, and the draft highlights it.
- **Prompt `extract-4`** names parts of a unit ("pav kilo" 0.25), where a customer's name can stand and what a total is.
- **Words of respect** ("bhai", "ji", "garu") are left out when a customer is matched.

**Results (2026-12-12), fields right:**

| | English | Hindi | Telugu | All | Silent |
|---|---|---|---|---|---|
| Our parser, bills it is sure of (59 of 84) | 100 % | 100 % | 100 % | 100 % | 0 |
| Every bill, parser then Groq | 100 % | 98.2 % | 96.7 % | 98.3 % | 0 |
| Every bill, parser then OpenRouter | 100 % | 98.2 % | 96.7 % | 98.3 % | 0 |
| Every bill, parser then Gemini | 100 % | 99.4 % | 96.0 % | 98.5 % | 0 |

On the first run, before any fix and with the first 60 bills, our parser was sure of 9 and alone got 62.9 % of fields
right. The order of the providers (D19) stays. Names left over are matched by Groq whoever read the bill, as in the
router. OpenRouter's free pool refused most calls and needed six rounds to answer all 25 bills it was asked.

**How far to trust this:** the bills were written by the developer and the agents were improved on these same bills, so
real notes will score lower. Voice notes and photos are not measured: there are no real samples yet.

**Why these bars:** the owner reviews every draft before it is issued, so a highlighted mistake costs a few seconds and
a silent one can reach a customer.

**Changed (2026-12-15): the price of a weight.** For "500 g badam, 200 rupees" a model answered ₹0.40, the price of one
gram, and the draft made ₹0.80 a kilo of it. A price said with grams or millilitres is now read as whichever of "one gram"
and "the whole line" is nearer the shop's own price. An item not in the list goes on the bill in kilos or litres, with
₹5 or less taken as the price of one gram. The eval's figures are the same as before.
