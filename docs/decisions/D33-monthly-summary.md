# D33 · Monthly summary, its files for the CA, and top sellers

**Decision (2026-12-12), for F7 and FR-9.3:**
- **Figures are worked out when the page asks**, from the month's issued bills and expenses (`src/domain/reports.ts`,
  pure code), and are not stored. A cancelled bill or a changed expense can never leave an old figure behind.
- **Profit = sales less expenses, both before GST.** For a shop that charges no GST, the GST it paid is a cost, so its
  expenses count in full. The month's own bills decide which rule applies; a month with no bills uses the shop's GST
  type. **To confirm with the CA.**
- **The text is written when the owner asks** ("Explain this month"), not by a job on the 1st. Most shops would not read
  one every month, and each text uses the shared free AI limits. One text is kept per month and language, with a key of
  the figures it was written from; when the figures change, the page offers the button again. Asking counts in the
  shop's daily AI limit.
- **The model never sees an amount and never writes one.** It gets facts worked out by code, with placeholders such as
  `{sales}`, and code puts the figures in. A reply with a digit, ₹, %, an unknown or missing placeholder, or no letter
  of the right script is refused, with one retry. What this cannot catch is a wrong sentence around a right figure, so
  the page says that AI wrote the words.
- **PDF and CSV come from the same rows**, labelled a summary and not a GST return. The AI text is not in them. The
  worker makes the PDF; the CSV is made at once.
- **Top sellers:** five items, this week (from Monday) or this month, by money or by quantity, on the same page.
- **No new queue.** The text runs on the system queue and the PDF on the PDF queue: another worker would ask Redis for
  jobs all day.
- **Saving a file** is done for the web only. Phones need a share sheet, which comes with the mobile apps.

Contract: `GET /reports/monthly`, `POST /reports/monthly/explain`, `GET /reports/monthly/file`, `GET /insights`.

**Trial (2026-12-12)** on five invented months in three languages, read by the developer's AI assistant, not by native
speakers. First version: 14 of 15 written, twice in a row; both misses were Hindi. One model wrote Hindi in English
letters, and a month with no bills had no `{sales}` while the prompt asked for it. With the prompt corrected, 15 of 15,
one after its retry. All three text models answered some of them.
