# D15 · Payments and the udhaar ledger

**Decision (2026-12-11):**
- **What is owed and what came in.** A customer owes for *debts*: issued bills and manual udhaar entries
  (credit given without a bill, with a note, FR-5.3). Debts are reduced by *credits*: payments (cash, UPI,
  bank, other) and adjustments (a write-off or settlement discount, no money moves). Money is in paise.
- **Oldest first (the owner chose this).** A payment against a bill goes to that bill and may not be more
  than what is left to pay on it. A general payment or an adjustment goes to the customer's oldest unpaid
  debts in date order (bills by bill date, udhaar entries by their date, then by when they were made). What
  is left over is advance credit, and it pays the next debt as soon as one exists (a new bill on Issue, a
  new udhaar entry, or a debt that opens again after a void). So a customer never has unpaid debts and
  unused advance at the same time.
- **Bill status** follows what has been paid on it: nothing → Issued, part → Part-paid, all → Paid. A paid
  or part-paid bill keeps its link and can still be shared. The customer page and the PDF show Paid and the
  amount due; each PDF is named by status and amount paid, so an old one is never shown after a payment.
- **Walk-in bills** have no customer and no ledger; a payment can still be recorded against the bill.
- **Mistakes are voided with a reason (the owner chose this), never deleted.** A voided payment,
  adjustment or udhaar entry stays in the ledger, struck through, and what it paid or owed is undone; then
  advance credit is applied again oldest first.
- **Cancelling a bill with money paid on it is refused (the owner chose this)** until those payments are
  voided, so money is never moved silently.
- **Dates:** a payment or entry date is today or earlier in India time. Each new payment and entry needs an
  `Idempotency-Key`, as bills do, so a retried request never records money twice.
- **Ledger balance** = debts − credits (FR-5.1). It is negative when the customer has paid in advance.
  *Oldest unpaid date* is the date of the oldest debt not fully paid. *Total receivable* is what is left to
  pay on all debts, walk-in bills included (FR-5.4).
- **Statement (FR-5.4; the owner chose a message):** a WhatsApp message in the customer's language with the
  amount due, the oldest unpaid date and the link of each unpaid bill (the D14 links). No new public page.
- **Dashboard figures:** today's sales (bills issued today, not cancelled), money due (total receivable),
  overdue (left to pay on bills past their due date), all from the database.
- **API:** `POST /payments`, `GET /invoices/{id}/payments`, `GET`/`POST /customers/{id}/ledger`,
  `POST /ledger/{id}/void` (payments, adjustments and udhaar entries), `POST /customers/{id}/statement`,
  `GET /dashboard`. Invoices carry `paidPaise`; customers carry `balancePaise` and `oldestUnpaidDate`.
- **How it is kept right:** after every change of money (a payment, adjustment, udhaar entry, void, Issue
  or Cancel) the customer's whole ledger is applied again from the start by one pure function in
  `src/domain/ledger.ts`, and the bills, udhaar entries and the customer's balance are written in the same
  transaction. Every such transaction first writes the customer record, so two at once for the same
  customer cannot both commit; the database retries the loser.

**Why:** FR-5.1 to FR-5.4 say what is recorded but not how a general payment meets the bills, how a mistake
is undone, what happens to a cancelled bill that was paid, or what a shared statement holds.

**Open:** reminders (Phase 4) stop when a bill is paid; nothing to stop yet. The CA confirms adjustments as
the way to record a settlement discount.
