# D13 · Manual invoice: maths, numbering, draft, issue, cancel

**Decision (2026-12-11):**
- **Maths in whole numbers.** Money in paise, quantity in thousandths, rates and percent discounts in
  hundredths of a percent. Every division rounds to the nearest whole number, halves up. Per line:
  - gross = qty × rate;
  - discount = an amount in ₹, or a percent of gross; it comes off **before** tax and may not exceed gross;
  - if the price includes GST, taxable = (gross − discount) × 10000 / (10000 + rate), otherwise
    taxable = gross − discount;
  - same state: CGST = SGST = taxable × rate / 20000, each rounded, so the two halves are always equal;
    another state: IGST = taxable × rate / 10000;
  - one line may come to at most ₹100 crore before discount; a bill has at most 100 lines.
- **Total** = the sum of the lines, rounded to the rupee (50 paise and up rounds up), with a round-off line
  between −₹0.49 and +₹0.50 (FR-2.6).
- **No GST** for a composition or unregistered business: the document is a Bill of Supply and every tax
  amount is 0 (FR-2.1).
- **Place of supply** is the customer's state, or the shop's state for a walk-in sale.
- **Walk-in sale:** the customer is optional. A walk-in bill cannot go on a customer's udhaar ledger
  (Phase 4). The CA confirms that B2C bills without the recipient's name are fine under Rule 46.
- **Due date:** 7 days after today by default, changeable per bill; on Issue it may not be before today.
- **Draft → issued → cancelled.** A draft has no number and is saved with `PUT /invoices/{id}` and the
  whole draft (same reason as D12). Only a draft can be edited or issued; only an issued bill can be
  cancelled; cancelling keeps the number (FR-2.9, D7). There is no draft delete yet.
- **Issue** happens in one database transaction: the next number from a counter per business, series and
  financial year; the draft becomes issued; the seller's and the customer's details at that moment are
  copied onto the bill (FR-3.4); the tax is worked out again with the current business and customer.
  A clash on the number is retried up to 3 times.
- **Numbers:** `{prefix}/{YYYY-YY}/{0001}`, for example `INV/2026-27/0001`, at most 16 characters
  (FR-2.3). If a long prefix or a large count does not fit, the year shortens to `2627`; if it still does
  not fit, Issue fails. The financial year runs April to March and dates are India time (UTC+5:30).
- **Stock** is lowered on Issue for items that track stock, and put back on Cancel. Each change is
  recorded as a stock movement (`sale` or `cancel`). This is FR-9.1 and was planned for Phase 5; the
  owner chose to build it now so stock is right from the first bill. Manual stock adjustment stays in
  Phase 5. Stock may go below zero (a shop sells what is on the shelf even when the count is wrong).
- **No double drafts:** `POST /invoices` needs an `Idempotency-Key` header (16–64 letters, digits, `-`,
  `_`). The app makes one key per new bill; a repeat with the same key returns the first draft (200).
- **The app shows totals while typing** with its own copy of the maths (`lib/domain/invoice_maths.dart`),
  but the API works everything out again and its numbers are the ones saved. Both are tested on the same
  cases in `packages/contract/test-vectors/invoice-maths.json`.

**Why:** the requirements say how tax is split and rounded (FR-2.4, FR-2.6) but not where discounts go,
how a price with GST inside is split, what a walk-in sale is, the default due date, how a retried save is
handled, or what happens when a number does not fit in 16 characters.

**Open:** the CA confirms the rounding (per-line CGST and SGST, the rupee round-off), discount before tax,
walk-in bills without a name, and cancel-and-reissue (D7).

**Added (2026-12-15), asked for by the owner: grams or kilos on a bill line.** Beside the quantity of a weight or volume the
owner chooses kg or g (litre or ml), and beside the price what it is for: a kilo, a gram, or the whole line. The app works
out the quantity and price in the item's own unit, and only that is sent and saved, so stock, totals and the API are as
before. The line shows the price per kilo it comes to. A price for the whole line is rounded to a paisa per kilo, so a line
over a kilo can be a paisa or so off; the bill's total is rounded to the rupee anyway.
