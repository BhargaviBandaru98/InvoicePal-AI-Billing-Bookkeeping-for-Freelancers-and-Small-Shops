# D21 · The Ledger agent: a sale's reading becomes a draft invoice

**Decision (2026-12-12):**
- **Where it runs.** In the same capture job, after the Extractor (D18 to D20), for a **sale** whose reading is
  saved, whether from our parser, a model or a photo. An expense gets no draft, its photo fills the expense form (D30); a photo
  with no reading gets no draft. The draft is made before the capture is marked ready, so the owner opens it from
  the capture (FR-1.2) and always ends at Confirm and Issue.
- **Matching, cheapest first** (requirements, section 7). Code matches the customer and each item to the business's
  lists as in D17: exact name, saved alias, then a spelling-tolerant match across scripts. Only names code could not
  match at all go to a model, with the numbered customer and item lists (names and aliases only, never phone numbers),
  and it answers with list numbers or null. Its reply is checked by a schema and against the lists; a number outside
  them is a bad reply. Names cannot be masked when matching them is the task, so this call goes **only to providers
  that do not use our data** (a new `privateOnly` router option); it never waits: busy or failed, the draft is made
  with what code matched. It counts in the same AI capture as the reading (D19). At most 300 names of each list are
  sent.
- **The draft, in code.** A matched item gives its name, HSN/SAC, GST rate and whether its price includes GST; its
  list price is used only when no price was said. The line is in the item's own unit, converted from the one said
  (D24); a unit that cannot be converted is kept and flagged, with no list price (a price per kilo is not one per bag). An item not in the list keeps the name said, **GST rate 0 and no HSN**, a price that includes tax, and is
  flagged: the owner picks an item or sets them. The unit said is mapped to a D12 code by the parser's unit words,
  else the item's unit, else PCS. Quantity becomes thousandths (at least 1), rupees become paise, a discount said
  becomes an amount. Due in 7 days, as a draft made by hand (D13). Lines, CGST/SGST or IGST and totals are worked out by the same code as a
  draft made by hand (`domain/draft.ts`, `domain/invoice.ts`), with the customer's state as the place of supply.
- **What the owner must check (FR-1.4).** The capture keeps `flags`, each `{code, line, said}`:
  `customer_not_matched`, `customer_match_low`, `customer_matched_by_ai`, `item_not_matched`, `item_match_low`,
  `item_matched_by_ai`, `unit_differs`, `no_rate`, `low_confidence` (below 0.75), `total_differs` (a total said more
  than one rupee from the bill's, so rounding is not flagged) and `discount_dropped` (a discount larger than its line
  is left out rather than failing the draft). A model's match is never sure.
- **Linked both ways, made once.** The capture keeps `invoiceId`, the invoice keeps `captureId` (FR-1.6: the file,
  transcript and reading stay with the bill). The draft's idempotency key is `capture-<captureId>`, so a job that runs
  again finds the same draft. If a Ledger step fails after its retry, the capture is still ready with its reading
  and no draft, and the owner bills by hand.
- **Ledger v1.** Steps `match` (code), `matchWithAi` (30 s, prompt `match-1`) and `draft` (30 s), each recorded in
  agent runs. The capture shows `matching` and then `checking_gst` while they run.

**Why:** The requirements' pipeline row 4 with the least code: the GST maths stays in tested code, the model sees only
the names it must match and only on providers that keep them private, and nothing the owner must check is hidden.

**Not decided here:** suggesting an HSN for a new item (the requirements' "owner confirms" step), which needs the
owner's review screen first; saving a name the owner confirmed as a new alias; drafting an expense (Phase 5).
