# D27 · The expense log

**Decision (2026-12-12):**
- **An expense** has a date (today or earlier in India), who was paid (optional), the amount paid with GST included,
  the GST in it (0 when there is no GST bill, always less than the amount), a category, how it was paid (cash, UPI,
  bank, other) and a note. Money is in paise. Adding one needs an `Idempotency-Key`, as payments do.
- **Edited and deleted, not voided.** An expense is the owner's own record, not a document given to a customer, so a
  mistake is corrected in place. An edit is a `PUT` with the whole record (D12), not the `PATCH` first planned.
- **Categories:** the eight of FR-6.2 are fixed codes with names in three languages. The owner's own category is a name
  (up to 40 letters) on an expense of category Other. There is no list to manage: the names offered are those used on
  the shop's expenses, and typing a new one adds it. The same name in other capitals keeps the first spelling.
- **The vendor's category is remembered by looking it up, not by storing it:** the category offered for a vendor is the
  one on their expense saved last. So a correction counts from the next expense on (FR-6.3), and nothing can go out of
  step when an expense is edited or deleted.
- **The list is one month at a time:** all its expenses, newest first, with the total, the GST in it and the sum of each
  category, added up by pure code in `src/domain/expenses.ts`. The app filters by category without asking again.
- **No stock and no supplier balance.** A stock purchase does not raise stock (D6), and what the shop owes a supplier
  is not recorded: an expense is money already paid.
- **API:** `GET`/`POST /expenses`, `GET`/`PUT`/`DELETE /expenses/{id}`, `GET /expense-choices` (vendors with their
  category, and own categories).

**Why:** FR-6.1 to FR-6.3 name the fields and the categories but not how a mistake is corrected, where the owner's own
categories live, or how a correction is remembered.

**Cost:** the month's list has no pages, and the choices read the shop's expenses (at most 200 vendors are returned).
That is small for the shops this is for; if it gets slow, pages are the first step.

**Next:** an expense from a photo, the AI's category for a vendor never seen before, and keeping the bill's photo are in
[D30](D30-expense-from-photo.md). By voice or a typed line is [D31](D31-expense-from-note.md).
