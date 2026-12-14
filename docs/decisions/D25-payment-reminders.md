# D25 · Payment reminders

**Decision (2026-12-12):**
- **Planned reminders are worked out, not stored.** `src/domain/reminders.ts` works out a bill's reminders from its due
  date, its bill date and its schedule every time they are asked for. The `reminders` collection keeps only what the
  owner did: one row per bill and day, sent or skipped. A payment, a cancelled bill, a voided payment or a changed
  schedule therefore takes effect at once, and there is no job that can fail to cancel a reminder (FR-4.4).
- **The schedule** is a list of days from the due date, at first 1 day before, on the day, 3 and 7 days after (FR-4.1).
  The shop's is in Settings. A bill can have its own days, or none. A customer can only be turned off; that wins over
  the bill and the shop, because the customer asked for it.
- **One reminder per bill at a time.** Only the latest day that has come is offered; earlier ones not sent show as
  missed, so a customer never gets three messages at once. It stays on the list until it is sent, skipped or the bill
  is paid. Days on or before the bill's own date are left out, as the customer has just been sent the bill.
- **No reminders** for walk-in bills, as there is nobody to send to. A customer with no WhatsApp number stays on the
  list; WhatsApp then asks the owner to pick the contact.
- **One tap** opens WhatsApp with the message ready (D5), and the reminder is saved as sent. InvoicePal cannot see
  whether the owner pressed send in WhatsApp; the bill's own Share button sends it again if needed.
- **9 am to 8 pm in India** (FR-4.3): the app's Send button is off outside these hours, and the API refuses to save a
  reminder as sent (`409 quiet_hours`). Skipping is always allowed.
- **Never twice:** a unique index allows one row per bill and day. Asking again returns the first answer.
- **The message** is a fixed text in English, Hindi and Telugu, in the customer's language, with the shop, the amount
  still to pay, the bill number and the link. It differs before the due date, on it and after it. No AI writes it.

**Notifications** (telling the owner that reminders are waiting, FR-4.2) are decided in D26.

**Why:** the plan was a `reminder.plan` job that stores every reminder at Issue and a `reminder.send` job at its time.
Both would have to be kept right on every payment, void, cancel and settings change, and a missed one sends a customer
a reminder for a paid bill. As the owner sends each reminder, nothing has to run at the exact time.

**Cost:** the list reads all unpaid bills of the shop that have a customer. That is small for the shops this is for;
if it gets slow, an index on status and due date is the first step.

**Added (2026-12-15), asked for by the owner:** besides the days offered, the owner can type a number of days before (1 to
30) or after (1 to 60) the due date, in Settings and on one bill. The API took these already.
