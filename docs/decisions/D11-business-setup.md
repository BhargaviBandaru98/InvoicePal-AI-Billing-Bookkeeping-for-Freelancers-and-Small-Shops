# D11 · Business setup details

**Decision (2026-12-10):**
- **Invoice prefix:** 1 to 3 capital letters or digits (default `INV`), so a number such as
  `INV/2026-27/0001` stays within the 16 characters of FR-2.3.
- **Reminders at setup:** only on or off. The reminder schedule comes with the Reminder agent in Phase 4.
- **Setup call:** `POST /business`, added to the contract and the requirements doc's API table. It saves the
  business, the owner's WhatsApp number, app language and consent (date and terms version) in one transaction.
  Only one business per owner; a second call gets `409 business_exists`.
- **Owner's phone:** a 10-digit Indian mobile (`[6-9]` then 9 digits), stored without +91. It is never
  logged (logger redaction) and never sent to an AI model.

**Why:** the requirements name a three-step setup and `GET`/`PATCH /business` but no call that creates the
business, and do not fix the prefix length, the reminder choice or the phone format.

**Also:** the `users` collection gains `firebaseUid` (unique), `email`, `termsAcceptedAt` and `termsVersion`
for Google sign-in (D2) and DPDP consent.
