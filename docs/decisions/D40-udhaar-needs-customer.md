# D40 · Udhaar needs a customer with a number

**Decision (2026-12-15), asked for by the owner:**
- **Issue asks how the bill is paid:** *Paid now* (cash, UPI, bank or other) or *Udhaar (pay later)*. Paid now records the
  whole amount as a payment straight away, so the bill is Paid.
- **A walk-in sale is paid now.** No name or number is needed, as before. Udhaar for a walk-in is refused: money owed
  by nobody cannot be reminded or collected.
- **Udhaar needs a customer with a WhatsApp number**, so reminders (D25) can reach them. A customer without one can
  still buy and pay now.
- The server enforces both (`POST /invoices/{id}/issue` with `paidNow`); the app explains which one is missing.
- Bills issued before this keep what they were; an unpaid walk-in bill from before can still be paid as usual.
- Sent again after the bill was issued but before its payment was saved, Issue with `paidNow` records only that payment,
  once (its idempotency key is the bill's).

**Why:** the owner found that a walk-in bill could be left unpaid, with no one to remind.
