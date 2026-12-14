# D23 · Who is staff, and the Agent runs page

**Decision (2026-12-12):**
- **Staff are named in the server's settings.** `STAFF_EMAILS` lists the Google accounts of InvoicePal's own staff,
  separated by commas; empty (the default) means nobody. The server checks it on every request against the email in the
  verified sign-in token, and only when Google says the email is verified. Nothing about staff is saved in the
  database, so no one can be made staff from inside the app; a change needs a restart of the API.
- **The app is told in the session** (`staff: true`) and then shows "Agent runs" in Settings. Everyone else gets "page
  not found" in the app and `403 forbidden` from the API. Staff also need a shop of their own to get into the app, like
  any user.
- **One exception to "every query adds `businessId`".** `data/staff.ts` is the only code that reads across businesses
  (D26 adds one more: which businesses have a device to notify).
  It has two reads and no writes, and only the staff routes use it; a run's capture and steps are still read within the
  run's own business.
- **The list** shows each try of each step, newest first, with the business, time, duration and model or error. Filters:
  failed, slow (10 seconds or more; a usual model call takes 1 to 5), and part of the business's name.
- **One run** shows what was read and every try for that capture, oldest first, with model, prompt version, tokens, cost,
  error and output. Phone numbers in the text and outputs are hidden by the server, in all three scripts; customer names
  are shown, since judging a match needs them.
- **A job that fails as a whole** (a database error on the last attempt) is now saved as a run too: agent `capture`, step
  `job`, with the kind of error only. Sentry has the full error.

**Why:** D10 asks for a staff page, but v1 has one owner per business and no roles. A list in the settings needs no new
collection, screen or sign-in, and the email comes from Google, not from the user.

**Not decided here:** roles inside a shop; deleting old runs; opening the voice note or photo from the page.
