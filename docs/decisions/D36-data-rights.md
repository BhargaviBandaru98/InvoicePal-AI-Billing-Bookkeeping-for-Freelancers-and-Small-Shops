# D36 · How long bills are kept, a copy of the data, and deleting the account

**Decision (2026-12-14), the first part asked for by the owner:**

**How long bills are kept** (`keepBills` on the business)
- The owner chooses at setup, and can change it in Settings: **8 years**, 10 years, or as long as there is an account.
  It is optional: without a choice it is 8 years.
- Why never less than 8: section 36 of the CGST Act asks for 72 months after the yearly return is due. A bill of
  1 April 2026 belongs to the return due on 31 December 2027, so it is needed until 31 December 2033: 7 years and
  9 months. **A CA has not confirmed this yet.**
- A job at 3 am deletes **paid and cancelled** bills older than the choice, with their payments, reminders, stock history,
  voice note or photo, and PDFs. Unpaid bills are never deleted, and expenses are not deleted by age.
- What a customer owes never changes by this. When a bill was paid with money not recorded against it, that amount stays
  in the ledger as a plain entry with the bill's number.

**A copy of everything** (Settings → Your data → Download my data, `GET /business/export`)
- One ZIP file: spreadsheets (CSV) of the shop, customers, items, bills, bill lines, payments and udhaar, and expenses;
  every bill as a page to print; the photos of purchase bills. Headings are in English, for the CA and other software.
- Not in it: voice notes, photos used to make a bill, and stock history. What they led to (bills, stock) is in it.
- Five an hour for one shop. If a file cannot be read, the download fails instead of being short without saying so.
- The ZIP is written by our own small code (`src/files/zip.ts`): Node has the compression, and no library was needed.

**Deleting the account** (`POST` and `DELETE /account/deletion`)
- The owner confirms, after being told to download the data first. The account is deleted **30 days later**; until then
  everything works, the date is shown in Settings and on the Dashboard, and one button keeps the account.
- The 3 am job then deletes the shop's records in every collection, its files with their old versions (Backblaze B2 keeps
  those), the business, the Firebase sign-in, and last the user. A run that fails is tried again and goes on where it
  stopped. Customers' bill links stop working.
- The sign-in at Firebase can only be deleted with `FIREBASE_SERVICE_ACCOUNT_FILE` (or the emulator). **Without it the
  sign-in, with the name and email at Firebase, stays**; the worker logs a warning at start. Needed before real shops.
- Backups keep deleted data until they expire (14 days).
- We do not stop a GST-registered shop from deleting early: keeping the records is the shop's duty, and the app says so.

**Data layer:** `src/data/erasure.ts` is the third recorded exception to "every query adds `businessId`" (after D23 and
D26): the nightly job finds due accounts and old bills of all shops. Every delete still names one business.

**Added (2026-12-15), asked for by the owner: an own number of years.** In Settings the owner can type 8 to 50 years
(`keepBillsYears`). The owner had asked for any number, such as 2; below 8 is refused for the reason above, for every shop, as
an unregistered shop can register later. It is saved with `keepBills: always`, so an app installed earlier, which does not
know the field, can only make bills stay longer. Whether an unregistered shop may keep bills for less is for a CA.
