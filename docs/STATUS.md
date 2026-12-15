# Status

_Last updated: 2026-12-15_

## Current phase: Phase 7 — Mobile app release (started); Phase 6 waits for a host

Phases 1 to 6 as far as built are in `main` (pull request 27, merged 2026-12-14).

### Done in Phase 7 (branch `phase-7/android-app`)
- Android: name and icon, internet and microphone permissions; CI builds a test APK (`invoicepal-test-apk`) that uses the
  developer's computer over a USB cable.
- Sharing a bill on a phone has "Send PDF": the PDF with its message goes to the phone's share sheet, so to WhatsApp.
  Files (reports, the copy of the data) go there too. New library: `share_plus` (`lib/core/files.dart`).
- Fonts are inside the app (`apps/app/assets/fonts`, 4.5 MB, with their licences), so it looks right offline. In a browser,
  Flutter itself still fetches some spare fonts from Google.
- `docs/run-on-ubuntu.md`: how to run everything on an Ubuntu laptop, and the test APK on a phone.
- Checks: flutter analyze, 154 app tests, the web build. **Not run:** no Android build yet (no Android tools on this
  computer; CI does it) and nothing on a real phone, sign-in above all.

- Branch `phase-7/bill-units-own-days`, asked for by the owner: kg or g on a bill line with the price per kg, per g or for the
  line (D13); reminder days typed by the owner (D25); bills kept for a number of years the owner types, 8 or more (D36).
  Also Settings → Bill design (D38): three styles, four colours, two kinds of letters and the owner's own heading line.
  Each style was drawn with Chrome and looked at, in English and Telugu, as a PDF and at phone width.
  Checks: lint, typecheck, 442 API unit tests, 161 app tests. **Not run:** integration and e2e tests (CI); not tried on a phone.
  Later, not built: reminders sent without a tap (WhatsApp Business API, D5).
- Branch `phase-7/udhaar-needs-customer` (D40), asked for by the owner: Issue asks Paid now or Udhaar; a walk-in sale
  must be paid now, and udhaar needs a customer with a WhatsApp number. Checks: lint, typecheck, 446 API unit tests,
  164 app tests. **Not run:** integration and e2e tests (CI); not tried on a phone. Demo customers have no numbers, so
  udhaar to them is refused until a number is added.
- Branch `phase-7/stock-from-purchases` (D39), asked for by the owner: a Stock purchase in Expenses can list the items it
  brought in, and saving raises their stock; changing or deleting the expense follows. Checks: lint, typecheck, 444 API
  unit tests, 162 app tests. **Not run:** integration tests (CI, Docker); not tried on a phone.
- Branch `phase-7/voice-language-demo-data`:
  - A Telugu voice note came back in Tamil letters. Whisper now hears a note again in the app's language when its guess is
    not English, Hindi or Telugu, or is unsure, and the model is `whisper-large-v3` (D20). Checked on the owner's six notes:
    all came back in the right script. That is not a measure of accuracy.
  - "500 g badam, 200 rupees" no longer becomes ₹0.80 a kilo when the model answers with the price of one gram (D24).
  - `npm run demo:data --workspace services/api -- <businessId> --apply` fills one demo shop with a month of made-up bills,
    payments, dues and expenses through the app's own stores; run again, it adds the bills of the days since. Run on the
    owner's demo shop on 2026-12-15: 60 items, 18 customers without phone numbers, 245 bills.
  - Checks: lint, typecheck, 440 API unit tests, the agent eval, 154 app tests. **Not run:** integration and e2e tests (CI).
- Branch `phase-7/android-sign-in`: on Android, Google sign-in uses the phone's own account chooser
  (`google_sign_in_android`; not the `google_sign_in` package, which loads a Google script in the web app). The first APK failed
  on a real phone with "missing initial state", from Firebase's browser page. **Not tried on a phone yet.**
- Merged in PR 32: the workflow "Android APK" builds the app for the live server, signed with the project's own key
  (`docs/android-apk.md`). It builds; the first APK installed on a real phone.
- Merged in PR 30 (D37): the API and worker can run as one service (`src/all.ts`) on Render's free plan
  (`render.yaml`), the web app goes to Firebase Hosting (`firebase.json`), and the app waits up to 90 s for a server that
  slept. Steps: `docs/deploy-render.md`. Checks: lint, typecheck, 436 API unit tests, 154 app tests, PDFs with the local
  Chrome. The CI test with 512 MB and 0.1 CPU passed: ready after 43 s, a PDF
  in 21 s, 301 MB at most. **Live since 2026-12-15:** the server at
  `https://invoicepal-api.onrender.com`, the app at `https://invoicepal-f8de7.firebaseapp.com`. Tried there: sign-in with a real
  Google account, shop setup, a typed bill read by the AI, issuing it, the customer's link and its PDF. **Not tried there:**
  a photo, a voice note, reminders.
- Branch `phase-7/sign-in-fix`: with the test sign-in and popups blocked, a release build stayed blank after signing in.
  It now shows "Sign-in didn't finish" instead; a debug build (`flutter run`) signs in by redirect, checked in a browser.

### Still to do for Phase 7
- Notifications on Android; a photo kept when Android closes the app behind the camera.
- Offline: local database, sync endpoints, bill numbers per device, conflicts, captures waiting for the AI.
- Release: a real Firebase project with the Android app, a signing key, the deployed API, `SITE_URL`, Play Store.

## Phase 6 — Production hardening and web launch (what needs no host is built)

### Done in Phase 6 (branch `phase-6/security`, D35)
- Security review (OWASP Top 10), data-isolation tests over every route of the contract, and limits on every route.
  What was found and fixed is in D35; tests in `services/api/test/unit/security.test.ts`.
- Checks: lint, typecheck, 426 API unit tests; signed uploads tried against the real B2 bucket (wrong size and wrong
  type refused, test file deleted). **Not run here:** the integration tests (CI).

### Done in Phase 6 (branch `phase-6/data-rights`, D36)
- Contract first: `keepBills` on the business, `deletionDate` on the user, `GET /business/export`,
  `POST`/`DELETE /account/deletion`.
- API: `src/data/erasure.ts` and the nightly job `data.erase` (`src/worker/processors/erasure.ts`, 3 am in India),
  `src/http/shop-export.ts` with `src/files/zip.ts`, `src/render/csv.ts` (now shared with the monthly report) and
  `src/render/shop-export.ts`, `removeAll` in the file store, `src/auth/sign-ins.ts`.
- App: the question in the last setup step, and Settings → Your data (`features/settings/your_data.dart`); the date of
  deletion is also on the Dashboard. The privacy policy says all of it, in three languages.
- Checks on 2026-12-14: lint, typecheck, 436 API unit tests, 152 app tests. The deletion tests
  (`test/integration/erasure.test.ts`) ran against Atlas in a database of their own, since dropped. Deleting files ran
  against the real B2 bucket with test files: no old version was left. All 9 e2e tests in Chrome against an API started
  without Redis; the ZIP was opened with another program and its figures read.
- **Not run:** the nightly job from its real schedule (needs Redis), deleting a sign-in at a real Firebase project, and
  the other integration tests (CI).

### Still to do for Phase 6
- **Waiting for a host that needs no credit card (D8):** load test, backups and restore drill, production set-up,
  monitoring and alerts.
- **Before real shops:** `FIREBASE_SERVICE_ACCOUNT_FILE` for the worker, or a deleted account keeps its sign-in at
  Firebase (D36); and the CA confirms that 8 years is long enough to keep bills.
- The pilot needs real shops, and before it the open checks: CA, Hindi and Telugu speakers, a real Firebase project.

## Phase 5 — Expenses, summary and insights (built, merged)

### Done in Phase 5 (branch `phase-5/expenses`, FR-6.1 by form, FR-6.2, FR-6.3 without the AI, D27)
- Contract first: `GET`/`POST /v1/expenses` (one month with its totals), `GET`/`PUT`/`DELETE /v1/expenses/:id`,
  `GET /v1/expense-choices` (known vendors with their category, and the owner's own categories).
- `services/api/src/domain/expenses.ts`: the categories and the month's sums (pure code). `src/data/expenses.ts`: the
  `expenses` collection, always limited to the business. No AI and no job.
- App: the Expenses page (month arrows, total, GST, categories as a filter, list) and the form to add, change or delete
  one. A known vendor brings their last category, which the owner can change.
- Checks: lint, typecheck, 348 API unit tests, 121 app tests. The integration tests of the store
  (`test/integration/expenses.test.ts`) were run once against Atlas in a database of their own, since dropped.
- Run in a browser on 2026-12-12: add, remembered vendor, edit form, delete, at desktop width and at 360 px in Telugu.
- The e2e test has a new expense step. It and the sign-in step passed three runs in a row, against an API started
  without Redis. **The full e2e suite was not run here** (see known issues); CI runs it.

### Done in Phase 5 (branch `phase-5/shop-details`, FR-2.1, asked for by the owner, D28)
- Contract first: `PUT /v1/business` (whole record) replaces `PATCH`; `billPhone` and `billLine` on the business and on
  the seller copied to a bill at Issue.
- Setup and Settings → Shop details ask "Does your shop have a GST number?" in plain words. A shop that does not charge
  GST sees no GST on items, bills and totals; its bill is titled "Bill", with phone and licence line under the address.
- Checks: lint, typecheck, API unit tests, 127 app tests. In Chrome against an API started without Redis: setup, shop
  details, an item, a bill and the customer's page for a shop with no GST number; and the e2e steps for setup, masters
  and expenses with a GST shop. **Not run here:** the integration tests and the full e2e suite (CI runs both).

### Photo reading on real bills (branch `phase-5/shop-details`, D29)
- The owner gave 45 photos of real bills (private: not in this repo). 42 were read with the first version (`extract-4`,
  `qwen/qwen3.8-27b` on Groq): none failed. Compared field by field with answers typed from the photos:

  | Bills | Names | Quantities | Row amounts | Total read | Draft adds up to the total |
  |---|---|---|---|---|---|
  | Printed shop bills (16) | 62/71 | 67/70 | 59/71 | 10/16 | 5/16 |
  | Hospital, finance, water receipts (7) | 9/15 | 10/14 | 10/15 | 7/7 | 6/7 |
  | Petrol slips (9) | 9/9 | 2/9 | 2/9 | 2/9 | 1/9 |
  | Handwritten English (5) | 10/28 | 19/28 | 22/31 | 5/5 | 3/5 |
  | Handwritten Hindi (3) | 5/18 | 9/14 | 25/48 | 2/3 | 0/3 |
  | Handwritten Telugu (2) | 5/31 | 26/42 | 12/14 | 1/1 | 0/1 |

- Most handwritten photos are only about 350 x 500 pixels, far less than a phone takes, so they are a harder test than
  real use. Names in handwritten Hindi and Telugu were often invented at a high confidence.
- Changed since: the photo prompt `photo-1`, the sums in code, and photos shrunk on the phone (checked in Chrome).
  **Hardly measured yet:** on 2026-12-12 `photo-1` read two of the handwritten ones again before the free limit ran
  out. A Telugu list stayed as bad as before (3 of 29 names, 19 of 29 quantities); a bill of amounts only was right,
  as before. The new prompt does not fix handwritten names.

### Done in Phase 5 (branch `phase-5/expense-photo`, FR-6.1 by photo, FR-6.3 with the AI, asked for by the owner, D30)
- Contract first: `expense` on captures, `captureId` on expenses, `GET /v1/captures/:id/photo`.
- `src/agents/extractor/expense.ts`: prompt `expense-2` and the checks in code; step `readExpense` of the Extractor (v6).
- App: Expenses → Snap a bill; the expense form opens filled in, says what to check, and shows the photo.
- Checks: lint, typecheck, 376 API unit tests, 131 app tests, the agent eval. In Chrome against an API started without
  Redis: the e2e steps for setup, the expense log and an expense with a photo. **Not run here:** the integration tests
  and the full e2e suite (CI runs both).
- **Real bills: only two read so far** (two DMart bills), about 1,500 and 1,800 tokens each. Vendor and total were
  right on both. On one, the cess was read as IGST; code now leaves that out (a unit test covers it, the bill was
  not read again). The other was read through the app in Chrome and saved, but its **date was wrong** (August read as
  June, on a small sideways photo) and the form did not warn. A wrong date that is possible cannot be caught by code.

### Done in Phase 5 (branch `phase-5/expense-voice`, FR-6.1 by voice or a typed line, D31)
- Contract first: `mode` on what is read of an expense.
- `src/agents/extractor/expense-note.ts`: prompt `expense-note-1`; step `readExpenseNote` of the Extractor (v7). Our own
  number reader must find the amount in the note, or the form says to check it.
- App: Expenses → Speak, with "Type it instead"; the note is shown above the filled form.
- Checks: lint, typecheck, 393 API unit tests, 133 app tests, the agent eval. Trial on 15 invented notes: see D31.
  **Not run:** the integration tests and e2e (CI), and no real voice note has been tried.

### Done in Phase 5 (branch `phase-5/stock`, FR-9.1 by hand and FR-9.2, D32)
- Contract first: `POST /items/{id}/stock-adjust`, `lowStock` on `GET /items`, `lowStockCount` on `GET /dashboard`.
- `src/data/stock-movements.ts` (moved out of `invoices.ts`): an adjustment has a key and no bill. `adjustStock` and
  `countLowStock` in the master store.
- App: Change stock in an item's form (`stock_dialog.dart`), a low-stock card on the dashboard, `/app/items/low`.
- Checks: lint, typecheck, 396 API unit tests, 136 app tests. **Not run:** the integration test of the transaction (CI).

### Done in Phase 5 (branch `phase-5/reports`, F7 and FR-9.3, D33)
- Contract first: `GET /reports/monthly`, `POST /reports/monthly/explain`, `GET /reports/monthly/file`, `GET /insights`.
- API: `src/domain/reports.ts` (the sums), `src/data/reports.ts`, `src/render/report.ts` (PDF and CSV from the same rows),
  `src/agents/insights` (prompt `insights-1`; the model sees no amount), `src/worker/processors/reports.ts`.
  `askRouter` moved to `src/agents/ask.ts`, shared by the agents.
- App: the Reports page (`features/reports`), which was the last "coming soon" page. The month arrows are now shared
  with Expenses (`ui/month_picker.dart`).
- Corrected on the way: a purchase bill on which the model found nothing now says "We could not read this bill" instead
  of "Some of the bill was hard to read".
- Checks on 2026-12-12: lint, typecheck, 413 API unit tests, 145 app tests, the agent eval, and a trial of the text (D33).
- In Chrome, with jobs run inside an API started without Redis: **all 8 e2e tests**, one of them new for Reports, and by a
  script since deleted: an expense typed in one line, Change stock, the low-stock card, and the page, text and PDF in
  Telugu. **Not run:** the integration tests, and e2e with the real worker and queues (CI runs both).

### Done in Phase 5 (branch `phase-5/report-month`, FR-7.1, asked for by the owner, D34)
- Contract first: `monthStartDay` on the business; `from` and `to` on the monthly report.
- The stores now read from one day to another (`reports.sales`, `expenses.between`); `periodOf` in
  `src/domain/reports.ts` gives a month's days.
- App: "Month starts on day 1" on the Reports page opens the choice (`month_start_dialog.dart`).
- Checks: lint, typecheck, 415 API unit tests, 146 app tests, all 8 e2e tests in Chrome with jobs run inside an API
  started without Redis, one of them changing the day. **Not run here:** the integration tests (CI).

### What CI found when the Phase 5 branches were pushed (2026-12-12)
- An integration test still expected version 6 of the Extractor (7 since D31): corrected.
- The e2e photo test could not pass in CI: without an AI key the app offers no photo. `e2e/services.ts` now sets a
  stand-in key when there is none.
- Maven Central refused the Dart generator's download (HTTP 429): CI now tries again after 1 and 2 minutes.
- Two vendors saved in the same millisecond could be listed in the wrong order: corrected.
- A Phase 3 test expected a fixed due date and failed from 13 December on: corrected from `phase-5/expense-voice` up.
  The branches before it (`phase-3/ledger-agent` to `phase-5/expense-photo`) still have it, so a new CI run there
  fails on that one test until the later branches are merged. All unit tests were also run with the clock 3, 120 and
  400 days ahead.

### Next
- Phase 5 is built. Before it is closed: CI on its branches, and the bills below.
- Read the same bills with `photo-1` and compare with the table above; read the purchase bills with `expense-2`.
- The CA confirms how profit is counted (D33), along with the open GST questions.

### Known issues (Phase 5)
- Photos: Groq's free plan allows about 58 a day for all shops together (D29).
- Groq sometimes refuses for a short time with HTTP 403 ("Access denied"). For texts another model takes over. For a
  photo the step's one retry follows at once and fails too, so the owner gets the blank form with the photo kept.
- **The free Upstash Redis used for local runs is used up:** 500,000 commands a month, reached on 2026-12-12,
  most likely by idle workers asking for jobs all day (not measured). Until it resets, or a Redis runs on this machine, the API and worker do not start
  here, so PDFs, capture and the full e2e suite cannot be run locally. CI has its own Redis, and the planned server
  (D8) runs its own too.
- While Redis refuses, the worker tries again at once and logs every refusal (124,000 lines in under 90 minutes).
- The new Hindi and Telugu strings, and the texts the Insights agent writes, need the native-speaker review.

## Phase 4 — Payment reminders (built, merged)

### Done in Phase 4 (branch `phase-4/reminders`, FR-4.1 to FR-4.5 except the notification, D25)
- Contract first: `GET /v1/reminders` (due now), `GET`, `PUT` and `POST /v1/invoices/:id/reminders` (the bill's
  reminders, its own schedule, sent or skipped), `remindersOff` on customers, error `quiet_hours`.
- `services/api/src/domain/reminders.ts`: works out a bill's reminders from its due date and schedule (pure code).
  `src/data/reminders.ts` stores only sent and skipped ones, one row per bill and day. No job and no AI.
- Messages before, on and after the due date in three languages (`src/render/strings.ts`).
- App: "Reminders to send" card on the dashboard and its list (Send on WhatsApp, Skip, Open bill); the bill's reminder
  log and its own days; the shop's days in Settings; a reminders switch on the customer form.
- Checks: lint, typecheck, 318 API unit tests, 107 app tests, the agent eval. The e2e test now also checks that an
  issued bill shows its planned reminders and a paid one none: 5 of 5 passed, three runs in a row, against Atlas. An
  earlier run, made while the other checks were running, failed: four requests (one of them the payments list, which is
  not new) got no answer within 15 seconds. The cause was not found; it did not come back.
- Integration tests (`test/integration/reminders.test.ts` is new) need Docker and were not run on this machine; CI runs
  them.
- Run in a browser on 2026-12-12 against the dev API and database: list, send, log, the bill's own days and back,
  Settings, and the bill at 360 px in Telugu. WhatsApp itself was not opened, only its link checked.

### Done in Phase 4 (branch `phase-4/notifications`, FR-4.2, D26)
- Contract first: `POST /v1/devices` saves the browser the owner asked to be notified on.
- Worker: `reminders.sweep` at 9 am in India, then one `reminders.notify` job per business with a device, both on the
  `system` queue (`src/worker/processors/reminders.ts`, `src/worker/push.ts`). At most one notification a day, only when
  a reminder became due that day; it gives the number waiting and names nobody.
- `src/data/devices.ts`: the `devices` collection, and the second recorded read across businesses (D26).
- App: "Notify me on this device" in Settings under Payment reminders, shown only where it can work. It asks the browser
  only after that tap; signing out turns it off. `web/firebase-messaging-sw.js` shows the notification.
- The privacy page (three languages) says that Firebase delivers notifications.
- New library: `firebase_messaging` (app). The server uses `firebase-admin`, which was already there.
- Checks: lint, typecheck, 328 API unit tests, 113 app tests, the agent eval, e2e 5 of 5. In real Chrome, with a push
  made by the test tool: the notification appears, a new one takes the old one's place, and a tap opens the reminders
  page. The device store and the queue were also run once against Atlas and the real Redis, in a database and queue
  prefix of their own that were removed after.
- **Not tested: a notification sent by Firebase itself.** It needs the real project (below); Firebase has no emulator
  for it. The switch was checked only in app tests, as it is hidden with the sign-in emulator.
- The integration tests for devices and the daily job passed in CI on the pull request.

### Still to do for Phase 4
- To turn notifications on (by the developer): a real Firebase project, its web settings and `FIREBASE_VAPID_KEY` in the
  app's build (`apps/app/README.md`), and `FIREBASE_SERVICE_ACCOUNT_FILE` for the worker (`.env.example`). Then send one
  for real.
- After Phase 4 and before real shops use the app: test capture with real bills, voice notes and photos (D24).
- Not decided: a report of what the AI read against what the owner corrected.

### Known issues (Phase 4)
- On an iPhone notifications work only when the site is added to the home screen; Android and iOS apps come later (D26).
- A reminder counts as sent when WhatsApp opens; InvoicePal cannot see whether the owner pressed send there (D25).
- A shop without Phase 4's setting uses the usual days: 1 day before, on the day, 3 and 7 days after.
- The new Hindi and Telugu strings and messages need the native-speaker review.

## Phase 3 — AI capture (built, merged)

### Done in Phase 3 (branch `phase-3/bill-parser`, FR-1.2, FR-1.3, D17)
- `services/api/src/agents/extraction.ts`: the `Extraction` schema from the requirements (section 7), checked by
  zod; `LOW_CONFIDENCE` 0.75 for highlighted fields (FR-1.4).
- `services/api/src/agents/script.ts`: Devanagari and Telugu digits to 0-9, a small transliteration of both
  scripts to Latin letters, and a folded key so one name in three scripts or spellings compares equal
  (चावल, chawal, chaawal → `caval`). No library.
- `services/api/src/agents/ledger/match.ts`: customer and item matching, exact → alias → spelling across
  scripts (edit distance on the folded key), one word of a longer name highlighted; two near-equal matches
  are highlighted, not guessed.
- `services/api/src/agents/extractor/`: our own bill parser (D17) for typed text or a transcript in English,
  Hindi and Telugu, in their scripts or in Latin letters: number words, units (to D12 codes), prices,
  "per"/"each", the customer ("for Ravi", "Ravi ko", "रवि को", "రవికి"), the stated total. Quantity and rate
  come in the item's own unit. Says `sure` only when everything was read and matched; otherwise lists why.
- Pure code; not yet called by any route or job (the capture runtime is the next branch).
- Tests: `test/unit/match.test.ts`, `test/unit/parser.test.ts` (25 tests). Checks: lint, typecheck, API 205
  tests and site 12 tests pass; e2e tests only listed, not run (nothing they cover changed).

### Done in Phase 3 (branch `phase-3/capture-runtime`, D18)
- Contract first: `POST /v1/captures` (typed text, Sale or Expense, `Idempotency-Key`) and
  `GET /v1/captures/:id`, with the `Capture` and `Extraction` schemas; Dart client regenerated.
- `services/api/src/data/captures.ts` and `agent-runs.ts`: captures and agent runs, every query by business; a
  capture goes queued → processing → ready or failed and never back. `namesForMatching` on the master store.
- `services/api/src/agents/runtime.ts`: `defineAgent`, `defineStep` (input and output checked by zod),
  `runStep` (timeout with an abort signal, retries given the previous error, one agent run saved per try).
- `services/api/src/agents/extractor/agent.ts`: Extractor v1, one `extract` step running our parser (45 s,
  1 retry).
- `capture` queue (job ID = capture ID, 3 attempts) and `services/api/src/worker/processors/capture.ts`:
  saves each step's result before the next, skips saved steps on a rerun, `extraction_failed` /
  `processing_failed` on failure.
- Tests: `agent-runtime.test.ts`, `captures.test.ts` (16 unit tests); `test/integration/captures.test.ts`
  (real MongoDB, Redis and worker; runs in CI only, no Docker here). Checks: lint, typecheck, API 222 tests,
  site 12 tests pass; Dart client builds and `dart analyze --no-fatal-warnings` passes; `flutter analyze`
  clean. E2E not run (no screen changed).
- Run on 2026-12-12 against the dev API and worker (Atlas, Upstash, Auth emulator): three typed bills went
  queued → ready in about 0.4 s; a repeated key returned the same capture; "Ravi Kumar ko 2 kilo chawal 120"
  was read sure (2 kg at ₹60, customer matched); "రవికి 3 కిలో బియ్యం" and "2 kg mangoes 100" were ready but
  not sure; one agent run each was saved with the capture's ID as the job ID.

### Done in Phase 3 (branch `phase-3/ai-router`, D19)
- Contract first: `aiBusyUntil` on a capture; `GET /v1/ai/usage` (enabled, limit, used, left). Dart client
  regenerated.
- `services/api/src/ai/`: one adapter per provider with its official SDK (Groq, OpenRouter, Gemini), the provider
  list with models and free limits (`providers.ts`), quotas and each business's daily AI captures in Redis
  (`quota.ts`), masking (`mask.ts`: phone numbers always; customer names and GSTINs for Gemini) and the router
  (`router.ts`: order, quotas, 429 cool-down, switch-off after 3 errors, 20 s per call, zod check, next provider).
- Extractor v2: `extract` (our parser) then `readWithAi` for a bill the parser is not sure of; prompt
  `extract-1`; `checkExtraction` decides whether the model's reading is sure. Every failed provider call is an
  agent run of its own.
- Job: all providers busy → back in the queue until the earliest reset, `aiBusyUntil` on the capture; over the
  daily limit, switched off or no key → our parser's reading.
- Settings: `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, optional `*_MODEL`, `AI_CAPTURE_ENABLED`,
  `AI_DAILY_CAPTURE_LIMIT` (in `.env.example`). `npm run ai:check` tries each key once.
- CI: the OpenAPI generator's jar is cached (`~/.openapi-generator`); Maven Central's 429 had failed a run.
- Tests: `ai.test.ts` (masking and router, 11), new capture tests (AI paths, waiting, usage route), runtime tests
  for call records; integration tests for the Redis quotas and a real worker that waits for a busy provider and
  then reads the bill (CI only). Checks: lint, typecheck, API 244 tests, site 12 tests pass; Dart client builds,
  `dart analyze --no-fatal-warnings` and `flutter analyze` pass. E2E not run (no screen changed).
- Run on 2026-12-12 against the dev API and worker with no AI key: `GET /v1/ai/usage` said enabled false, limit
  20; typed bills were read by our parser as before (queued → ready in about 0.4 s).

### Done in Phase 3 (branch `phase-3/uploads-speech`, D20)
- Contract first: `POST /v1/uploads` (signed link, headers, `fileKey`, 15 minutes); `CaptureCreate` takes kind
  text, audio or image with `text` or `fileKey`; a capture shows `fileKey` and `transcript`; new errors
  `transcription_failed` and `ai_unavailable`. Dart client regenerated.
- Files: `head` and `signPut` on the file store (S3 presigned PUT; the local folder signs links to
  `PUT /dev-uploads`, development only); `files/capture-files.ts` holds the types, the 10 MB limit and the key
  format. A file capture is accepted only for this business's upload of that kind, present, ≤ 10 MB and of the
  signed type. Upload links: 60 an hour per business.
- Speech: Groq Whisper adapter and `ai/speech.ts` (same fallback, quotas and records as the router, through the
  shared `tryInOrder`). Photos: `visionModel` per provider, sent only to providers that do not use our data.
- Extractor v3: `transcribe`, `extract`, `readWithAi`, `readPhoto`. Job: a voice note is transcribed once (AI
  needed, else `ai_unavailable`), then read like typed text; a photo goes to a vision model or is left for the
  owner with no reading.
- Bucket CORS: `npm run storage:cors` (shows; `-- --apply` sets). The dev bucket now allows PUT with
  `content-type` from `http://localhost:8090`.
- Settings: `GROQ_SPEECH_MODEL`, `GROQ_VISION_MODEL`, `OPENROUTER_VISION_MODEL` (in `.env.example`).
- Tests: uploads route, file captures, voice notes (transcript kept, no second send, `ai_unavailable`,
  `transcription_failed`, waiting), photos (vision model, no provider), local signed uploads and the dev route.
  Checks: lint, typecheck, API 260 tests, site 12 tests pass; Dart client builds, `dart analyze
  --no-fatal-warnings` and `flutter analyze` pass. Integration tests updated (CI only). E2E not run (no screen
  changed).
- Run on 2026-12-12 against the dev API, worker and B2 with no AI key: the preflight from `localhost:8090` was
  allowed and from another origin not; a voice note and a photo were uploaded straight to B2 (200); the voice
  note failed as `ai_unavailable`, the photo was ready for manual entry; a file never uploaded and a file PUT with
  another type were refused at capture.

### AI keys checked (2026-12-12, on `phase-3/uploads-speech`)
- Keys for Groq, OpenRouter and Gemini are in `.env`. `npm run ai:check` found: OpenRouter's `gpt-oss-120b` no
  longer free (now `meta/muse-ember-1.1:free`), Gemini called on the wrong API version (now v1beta) and too slow
  on Flash (now Flash-Lite), and Groq reading "saath" (60) as 7 (prompt `extract-2` names such number words). After
  the fixes all three read the test bill right; see D19.
- Live run against the dev API and worker: a typed Hinglish bill naming "Ravi Kumar" with a phone number, and a
  spoken English voice note via B2 and Groq Whisper (1.5 s), were read right and sure, with no phone number in the
  reading; a bill with only "Ravi", and a Telugu one, were read right but left unsure for the owner. Each AI
  capture counted once in `GET /ai/usage`.

### Done in Phase 3 (branch `phase-3/ledger-agent`, D21)
- Contract first: a capture shows `invoiceId` and `flags` (new `CaptureFlag` schema: code, line, said); an invoice
  shows `captureId`. Dart client regenerated.
- Ledger agent v1 (`agents/ledger/`): `match` (code, D17), `matchWithAi` (only names code could not match, numbered
  lists, prompt `match-1`, only providers that do not use our data, never waits) and `draft` (HSN, GST rate and
  price from the item, unit words, GST split and totals by the shared `domain/draft.ts`). Runs in the capture job
  for a sale with a reading; an expense waits for Phase 5.
- Data: `getBusiness` by ID for the worker; invoices keep `captureId`; captures keep `invoiceId` and `flags`
  (`saveDraft`); the draft's key is `capture-<id>`, so a job that runs again makes no second draft. The AI router
  has a `privateOnly` option.
- Tests: the planning code (`ledger-agent.test.ts`) and the job end to end (draft, one draft per capture, expense,
  item not in the list, a model's match, a bad or busy reply, no names to a provider that uses our data, a total
  that differs, a discount dropped). Checks: lint, typecheck, API 275 tests pass; Dart client builds, `dart
  analyze --no-fatal-warnings` and `flutter analyze` pass. Integration tests updated (CI only). E2E not run (no
  screen changed).
- Run on 2026-12-12 against the dev API and worker with the real keys ("Ledger Test shop", regular GST,
  Telangana): a Hinglish rice bill drafted with CGST and SGST; a bill for a Karnataka customer drafted with IGST and
  its total said (₹300 against ₹259) flagged; a Telugu bill matched "రవి" to Ravi Kumar, highlighted; "kandi
  pappu" matched to Toor Dal by Groq (1.2 s), highlighted, and "biscuits" kept at GST 0 as not in the list; an
  expense made no draft.

### Done in Phase 3 (branch `phase-3/capture-screens`, FR-1.1 to FR-1.6, D22)
- `apps/app/lib/features/capture/`: the capture screen (speak, snap or type, AI bills left today, steps, "AI is busy",
  "taking longer than usual", failures), `devices.dart` (microphone and photo picker behind interfaces),
  `wav.dart`, and `review.dart` (the flags of D21 as messages on the bill).
- `CaptureApi` in `lib/core/api.dart`; files go to the bucket with a plain client, without the sign-in token.
- The bill editor shows a captured draft's source and flags, with "Choose item" on a flagged line. New bill now opens
  the capture screens; "Type a bill" is one line, with "Fill in the full form" for the editor. Strings in all three
  languages.
- Prompt `extract-3` (D19): a bare price in a note is the rate. Found in the browser run below, where "2 kg … 60" was
  drafted at ₹30 a kilo.
- Tests: `test/capture_test.dart` (12) and the changed New bill test; the e2e test takes the new step to the form.
- Checks: app `flutter analyze` clean and 90 tests pass; API lint, typecheck and 275 unit tests pass. Integration
  tests (no Docker) and the e2e test were not run on this machine; CI runs them.
- Run in a browser on 2026-12-12 against the dev API, worker, B2 and real models ("typed", voice and photo each made
  a draft with the right customer, quantities and prices, and "biscuits", "milk" and "Soap" marked as not in the
  list). The voice note was the Windows-voice file fed in as the microphone, and the photo a bill drawn on a canvas
  fed in as the chosen file; a real microphone, camera and handwritten bill have not been tried.

### Done in Phase 3 (branch `phase-3/agent-runs`, D10, D23)
- Contract: `GET /v1/staff/agent-runs` (filters `show` and `q`, paging) and `GET /v1/staff/agent-runs/{id}`; `staff` in
  the session; error code `forbidden`. Dart client regenerated.
- API: `STAFF_EMAILS` in `config/env.ts`, checked against the verified email in the sign-in token; `http/staff.ts`
  (staff check, phone numbers hidden); `data/staff.ts`, the only reads across businesses; an index on `agentRuns` by
  date. A capture job that fails as a whole is now saved as a run.
- App: `lib/features/staff/agent_runs_screen.dart` (the list and one run step by step), opened from Settings by staff
  only; `MasterList` can now be a list without an Add button. Strings in all three languages.
- Tests: `test/unit/staff.test.ts` (7), `test/integration/staff.test.ts` (3), `test/agent_runs_test.dart` (6), and the
  failed job in `captures.test.ts`.
- Checks: API lint, typecheck and 284 unit tests pass; app `flutter analyze` clean and 96 tests pass. Integration tests
  (no Docker) and the e2e test were not run on this machine; CI runs them.
- Run in a browser on 2026-12-12 against the dev API with the test account as staff: the 60 real runs of the day, one
  opened step by step, also at 360 px. None of them had failed or was slow (checked in the database), so those two
  filters have only shown an empty list on real data.

### Done in Phase 3 (branch `phase-3/agent-eval`, D24)
- `services/api/evals/`: 84 invented bills in three languages (`bills.ts`), the real capture job with stores in memory
  (`pipeline.ts`), the field-by-field scorer (`score.ts`), the models' saved replies (`recordings/`) and the report
  with the bars (`main.ts`). `npm run eval:agents` needs no key; `-- --ask <providers>` asks for missing replies.
- CI runs it in the "API and worker" job on every pull request and fails below a bar or on a missing reply.
- Fixed from what it showed: the parser finds a customer named first, last or with "ki"/"ku" and reads Telugu plurals,
  quarters and one-and-a-half; a model's price is checked against the list price; every line is in the item's own unit
  (`src/agents/units.ts`); part of a longer name counts as read and is highlighted; prompt `extract-4`, extractor 4,
  ledger 2.
- Result: our parser is sure of 59 of the 84 bills with every field right (first run: 9 of 60). With a provider for the
  rest, 98.3 % (Groq, OpenRouter) and 98.5 % (Gemini) of fields are right and none is silently wrong; Telugu is the
  lowest at 96.0 to 96.7 %. Bars: 95 % per language, 98 % and nothing silent for bills the parser is sure of.
- Checks: lint, typecheck and 300 unit tests pass. Integration tests (no Docker) and the e2e test were not run on this
  machine; CI runs them. No app code changed.
- Run in a browser on 2026-12-12 against the dev worker: "Ravi garu ki 3 kg chawal 182, 2 packet biscuits 20" became
  3 kg at ₹60.67 and 2 packets at ₹20, with the customer and both items highlighted. The draft stays in "Share Test
  Kirana".

### Next
- Phase 3 is built. Left for its exit: the owner's review and merge of the open pull requests, and real samples (below).

### Known issues (Phase 3)
- No one is staff until `STAFF_EMAILS` is set in `.env` (and later in staging) and the API restarted (D23).
- Agent runs are kept for ever; a limit on age is not decided (D23).
- The eval's bills are invented and the agents were improved on these same bills, so real notes will score lower. Real
  bills, voice notes and photos are still to be collected; voice and photos are not measured at all (D24).
- The models still miss some Telugu words in Latin letters ("cheeralu", "bangaladumpa"); those lines are highlighted.
- The Hindi and Telugu number and unit words need the native-speaker review.
- A capture job that stalls twice (worker killed twice mid-step) is failed by BullMQ without running the
  processor, so the capture stays `processing`; the app says it is taking longer than usual and offers the form.
- The dev database holds a "Capture Test shop" and an "AI Router Test shop" (test users on the Auth emulator)
  from the 2026-12-12 runs.
- OpenRouter's shared free pool often answers 429 ("rate-limited upstream"); the router cools it down for 60 s and
  moves on, so in practice Groq and Gemini carry most readings. Free model lists change; re-run `npm run ai:check`.
- The Ledger agent does not yet suggest an HSN for an item not in the list (GST 0 until the owner sets it) or save a
  confirmed name as an alias (D21).
- An item not in the list gets a price that includes tax and GST 0; if the owner then sets a GST rate on the draft,
  the price is split, so they should check the price too.
- Provider free limits come from third-party reports and change often; re-check them on each dashboard.
- Daily provider counts use the UTC day; Gemini resets at midnight Pacific time, and a 429 covers the gap.
- A capture can wait up to a day for AI quota; the owner can finish it by hand meanwhile (review screen).
- Photos are entered by hand until `GROQ_VISION_MODEL` is set in `.env`; `qwen/qwen3.8-27b` read one made-up bill
  right. Until then the Snap screen still takes a photo and then says it could not be read.
- Speech-to-text has only heard a voice note made with the Windows voice in English; Hindi and Telugu voice notes wait
  for real samples.
- A price far from the list price both as a rate and as a line amount is taken as the rate; when a model says it is
  certain, it is not highlighted (D24).
- Upload links that never become captures leave files in the bucket; a B2 lifecycle rule comes with staging (D20).
- B2 does not enforce the signed Content-Type on a PUT; the capture check refuses a file of another type (D20).
- The dev database also holds "Uploads Test shop", "AI Keys Test shop" and "Ledger Test shop" users from the
  2026-12-12 runs.
- The CORS rule names only `http://localhost:8090`; add the staging and production origins to `CORS_ORIGINS` and run
  `npm run storage:cors -- --apply` for each bucket.

## Phase 2 — masters and manual invoice (done, merged)

### Done in Phase 2 (branch `phase-2/customer-item-masters`, FR-3.1 to FR-3.3)
- Decision D12: UQC units, whole-number paise / thousandths / hundredths of a percent, GST rate per
  item, "price includes GST", opening stock only, customer required fields, archive, `PUT` for edits.
- Contract: `GET`/`POST /customers`, `GET`/`PUT /customers/{id}`, the same for `/items`; search `q`,
  `includeArchived`, `limit` (1-200), `offset`; `404 not_found`.
- API: `customers` and `items` data layer (every query by `businessId`, case-insensitive sort and
  search, regex text escaped, stock never changed by a save), zod validation (GSTIN must match state,
  aliases trimmed and de-duplicated), routes need sign-in and a business. WhatsApp numbers redacted in
  logs. CORS now allows `PUT` (a test checks every method in the contract).
- App: Customers and Items screens (search, show archived, paging, empty states), add/edit forms in a
  sheet with checks on the device, archive and restore. Money, quantity and rate parsing in
  `lib/domain/numbers.dart` (no floats). Sheets now open above the phone bottom bar.
- Tests: API 61 unit tests plus integration tests of both stores (CI); Flutter 37 tests (forms, the
  numbers sent, archive, clearing a field sends null, search, 360 px Telugu, JSON the client sends).
- Run end to end on 2026-12-11 against Atlas with the Auth emulator: customer added, edited (WhatsApp
  cleared, language changed) and read back from Atlas; item with names in three scripts, ₹60.50/kg,
  5%, 2.5 kg opening stock saved as 6050 / 500 / 2500; Telugu search found it; low-stock tag shown.
  Screens checked at 360 px (Telugu, light), 768 px (Hindi, dark, with errors), 1280 px (English, dark).

### Done in Phase 2 (branch `phase-2/manual-invoice`, FR-1.5, FR-2.1, FR-2.3 to FR-2.6, FR-2.9, FR-9.1)
- Decision D13: whole-number maths with halves rounded up, discount (₹ or %) before tax, price with GST
  inside split out, CGST = SGST per line, rupee round-off, Bill of Supply with no GST, walk-in sale,
  7-day due date, draft → issued → cancelled, numbering per financial year in India time, stock lowered
  on Issue and put back on Cancel (FR-9.1 moved here from Phase 5), `Idempotency-Key` on create.
- Contract: `GET`/`POST /invoices`, `GET`/`PUT /invoices/{id}`, `POST /invoices/{id}/issue`,
  `POST /invoices/{id}/cancel`; `409 invalid_state`. Shared maths cases in
  `packages/contract/test-vectors/invoice-maths.json`.
- API: GST maths in `src/domain/invoice.ts` (pure); `invoices` data layer with counters and stock
  movements, Issue and Cancel in one transaction each, numbers retried on a clash; zod validation (real
  dates, percent up to 100%); customer and items must belong to the business; archived customers refused
  on new drafts. CORS allows the `Idempotency-Key` header.
- App: Bills list (All / Draft / Issued / Cancelled, search by number or customer), bill editor (customer
  or walk-in, items from the master, qty, rate, discount, due date, note, live totals, Save draft,
  Confirm and issue with a warning), issued bill view with Cancel and a reason. New bill → Type a bill
  opens the editor. The app's copy of the maths is `lib/domain/invoice_maths.dart`.
- Tests: API 110 unit tests (27 for the maths, 20 for the bill routes) plus integration tests of the
  bill store (CI: idempotency, 8 Issues at once get different numbers, new financial year, stock, cancel,
  isolation); Flutter 68 tests (the 20 shared maths cases, 11 bill screen tests incl. 360 px Telugu).
- Run end to end on 2026-12-11 against Atlas: bill for Ravi Kumar, 2.5 kg rice at ₹60.50 incl. 5% with
  5% off; screen and API agreed (taxable ₹136.85, CGST and SGST ₹3.42, round-off +₹0.31, total ₹144);
  issued as `INV/2026-27/0001` with seller and customer copied; stock 2.5 kg → 0 → 2.5 kg after Cancel,
  with `sale` and `cancel` movements. Checked at 800 px (English, dark) and 375 px (Telugu, dark). The
  test bill stays in the dev database as cancelled.

### Done in Phase 2 (branch `phase-2/invoice-pdf-share`, FR-2.2, FR-2.7, FR-2.8)
- Decision D14: one HTML template for the customer page and the PDF; the bill's language copied on Issue
  (customer's, or the shop's bill language for a walk-in sale) and changeable when sharing; Noto fonts
  from `@fontsource`, self-hosted; PDF made by the worker with `puppeteer-core` and an installed Chrome;
  Cloudflare R2 with a local folder until keys are set; `/i/{token}` link that always works and shows a
  cancelled bill as cancelled. `docs/gst-invoice-fields.md`: Rule 46 and Rule 49 fields, where each comes
  from, and the points for the CA.
- Rule 46(e): Issue refuses a tax invoice of ₹50,000 or more taxable value to a buyer without a GSTIN
  unless the customer has an address (pure check in `src/domain/invoice.ts`).
- Contract: `POST /invoices/{id}/share`, `Invoice.language`, public `/i/{token}`, `/i/{token}/pdf` and
  `/assets/{file}` with their own server (not under `/v1`); the contract test calls them there.
- API: `src/render/` (template, strings in three languages, Indian formats, state and unit names taken
  from the app's files with a test that they match), `src/files/store.ts` (R2 or local folder),
  `pdf` queue, worker job, public routes (no scripts, noindex, no referrer, rate limit, 202 page while the
  PDF is made), link token in no log line. Config: `PUBLIC_BASE_URL`, `CHROME_PATH`, `CHROME_NO_SANDBOX`,
  `R2_*`, `FILES_DIR`; production refuses to start without R2 and `PUBLIC_BASE_URL`. Docker image installs
  Chromium.
- App: Share on an issued, part-paid or paid bill: language chips (bill's language first), the message,
  Open WhatsApp and Copy link.
- Tests: API 151 unit tests (template, formats, names, fonts, share, public pages, PDF job, env, logs)
  plus a store integration test for the link token and PDF records (CI); Flutter 71 tests (share dialog,
  failure and retry, 360 px Telugu).
- Run end to end on 2026-12-11 against Atlas with the Auth emulator, the worker using local Chrome and the
  local folder: bill for Ravi Kumar (prefers Hindi) issued as `INV/2026-27/0001` in Hindi; the worker made
  the Hindi PDF; Share showed the Hindi message, `wa.me/91…` to his number; shared in Telugu → Telugu page
  and PDF; Cancel → the same link shows the Cancelled banner with ₹0.00 due and a PDF with the stamp. The
  test shop "Share Test Kirana" and its cancelled bill stay in the dev database.

### Done in Phase 2 (branch `phase-2/payments-ledger`, FR-5.1 to FR-5.4)
- Decision D15: a customer's ledger is debts (issued bills, udhaar) and credits (payments, discount /
  write-off adjustments). A payment for a bill pays that bill; a general payment pays the oldest debts
  first and the rest stays as advance. Bill status (due, part paid, paid) and the customer's balance come
  from applying the whole ledger again after every change. Wrong entries are voided with a reason, never
  deleted; a bill with payments cannot be cancelled until they are voided. Dates no later than today.
  Statement: a WhatsApp message with the amount due, the oldest unpaid date and links to the unpaid bills.
- Contract: `POST /payments`, `GET /invoices/{id}/payments`, `GET`/`POST /customers/{id}/ledger`,
  `POST /ledger/{id}/void`, `POST /customers/{id}/statement`, `GET /dashboard`; `Invoice.paidPaise`,
  `Customer.balancePaise` and `oldestUnpaidDate`; errors `has_payments` and `nothing_due`.
- API: `applyLedger` and `billStatus` in `src/domain/ledger.ts` (pure); `ledgerEntries` data layer
  (every query by `businessId`, `Idempotency-Key` unique per business). Each change runs in one
  transaction that first bumps a `ledgerVersion` on the customer (or the walk-in bill), so two changes for
  one customer at once cannot both win; Issue and Cancel apply the ledger too. The PDF key and job name
  carry the status and paid amount, so a payment makes a new PDF; the page and PDF show "Amount paid"
  and the amount due. Statement text in three languages.
- App: on a bill, paid and left to pay, Record payment (amount starts at what is left; cash, UPI, bank,
  other, or discount / write-off; date; note), its payments with Void. A customer row opens the ledger:
  balance and unpaid-since date, Add udhaar, Share statement, Record payment, every entry with Void, bills
  open from it; Edit customer moved there. Customers list shows each balance. Dashboard: today's sales
  and bill count, money due, overdue, latest five bills. Bills list chips: All, Draft, Due, Part paid,
  Paid, Cancelled. Screens left open in other tabs reload after any money change.
- Tests: API 178 unit tests (ledger maths, payment routes, statement, dashboard, PDF state, and IGST for a
  customer without a GSTIN in another state) plus a ledger
  store integration test (CI: oldest first and advance, two payments at once, retried payment, void and
  cancel, isolation, dashboard); Flutter 78 tests (payment, too much, void, udhaar, statement, dashboard,
  a bill open in another tab, 360 px Telugu).
- Run end to end on 2026-12-11 against Atlas with the Auth emulator and the worker: bill
  `INV/2026-27/0002` for Ravi Kumar (₹61.00) issued; ₹20 UPI payment → Part paid, ₹41 left, the page
  showed "Amount paid ₹20.00 / Amount due ₹41.00" and the worker made the `partially_paid-2000` PDF;
  Hindi statement with the bill's link; void → bill Due again; ₹15 udhaar, then a general ₹70 → bill paid,
  udhaar ₹9 paid, ₹6 owed; dashboard ₹61 sales, ₹76 due after voiding the ₹70. Fixes from the run: a bill
  open in another tab showed old figures; a bill cancelled without a reason read "Voided:". The test bill
  and ledger entries stay in the dev database.

### Done in Phase 2 (branch `phase-2/e2e-tests`, end-to-end browser tests)
- Decision D16: Playwright (`@playwright/test`) in the new `e2e/` workspace drives the installed Chrome
  through the release web build, the real API and worker, the Auth emulator, MongoDB and Redis. The tests'
  own API (:8181), worker and app server (:8191) are started by `e2e/services.ts` on database
  `invoicepal_e2e`, queue prefix `e2e` and a local PDF folder, so a run never touches dev data or jobs.
- API: new setting `QUEUE_PREFIX` (default `bull`, letters, digits and `-`) for the job queues' Redis keys.
- `e2e/tests/phase2.spec.ts`, one new shop each run: Google sign-in in the emulator and the 3-step setup;
  customer and item; bill by Type a bill (₹61.00 after round-off), Confirm and issue →
  `INV/2026-27/0001` Due; Share (message ends with the link, `wa.me` to the customer's number, Copy link
  puts the link on the clipboard), the customer page, the PDF made by the worker; ₹20 UPI → Part paid,
  "Paid ₹20.00", "Left to pay ₹41.00", the page shows "Amount paid"; ₹41 → Paid; ledger "Nothing due",
  ₹15 udhaar → "Owes ₹15.00", statement message; dashboard "Today's sales ₹61.00 Bills: 1",
  "Money due ₹15.00" and the bill as Paid.
- CI: job "End-to-end (browser)" (Docker MongoDB and Redis, Flutter build for the test ports, keeps the
  report and trace for 7 days when a test fails).
- Run here on 2026-12-11 against Atlas (`invoicepal_e2e`), Upstash and the Auth emulator: 5 of 5 passed,
  three runs in a row (about 27 s each). The CI job has not run yet.
- How to run locally: build the app as in `e2e/playwright.config.ts`, then `npm run test:e2e`.

### Done in Phase 2 (branch `phase-2/s3-storage`, D14 storage changed)
- Storage moved from Cloudflare R2 to any S3-compatible service, now Backblaze B2 (EU Central): R2 needs a
  Visa, Mastercard or credit card and the owner has only RuPay; B2's free 10 GB needs no card.
- API: `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET` replace the four
  `R2_` settings (all five or none; https endpoint with no path; production refuses to start without them).
  The S3 client sends only the checksums S3 requires. 180 unit tests.
- Docs: D14 (storage, with what it was and why it changed), D8 (files on B2; Oracle sign-up needs a card,
  open), D16, privacy page in three languages ("files in Backblaze B2 in the European Union", dated
  11 December 2026), requirements doc.
- Run against B2 on 2026-12-11: the owner made the account (no card), a private bucket in EU Central with
  default encryption and an application key for that bucket only. A file written and read back matched; a
  missing file read as none. The dev API and worker on B2: bill `INV/2026-27/0002` shared in Telugu, the
  worker made the PDF (47 KB) and stored it in B2 (nothing new in the local folder), and the customer link
  served it. PDFs made earlier in the local folder are made again into B2 the first time they are opened.

### Next in Phase 2
- CA review of sample invoices (tax invoice, bill of supply, other state, discount, round-off, cancelled,
  part paid) together with the CA points under Known issues.
- Merge PRs #1 to #8 in order (the owner merges).

### Known issues (Phase 2)
- CA to confirm the UQC for services and the 0.25% and 3% rates.
- New Hindi and Telugu strings need the native-speaker review.
- Integration tests for the masters and bills run only in CI (no Docker here).
- CA to confirm the D13 rounding, discount before tax, walk-in bills without a name, and D7.
- CA to confirm the field checklist in `docs/gst-invoice-fields.md` (billing address as delivery address,
  the computer-generated line, composition wording, HSN digits).
- The Docker image's Chromium is only built in CI, not run (no Docker here).
- Files on B2 are in the EU, not India (D14 notes this against D8). B2's free tier allows 2,500 file
  downloads a day; a public launch needs a paid plan. The new Hindi and Telugu privacy lines need review too.
- The staging server (D8, Oracle Cloud) needs a card at sign-up; decide the host again before staging.
- CA to confirm D15: a discount / write-off adjustment as the way to record a settlement discount.
- Reminders (Phase 4) must stop once a bill is paid (D15 open point).
- The statement message lists at most 10 unpaid bills; the rest are counted, not linked.
- Each local e2e run leaves its test shop in the Atlas database `invoicepal_e2e` (a few KB); wipe it now
  and then. Voice and photo bills join the e2e test in Phase 3, reminders in Phase 4.
- Atlas lets in only listed addresses: when this computer's address changes, add it again in Atlas
  (Security → Network Access).
- Bills: no draft delete, no one-off line without an item, no "add customer" from the bill picker, and
  no audit log yet. The bills list shows issued bills past due as Overdue only by the device's date.

## Phase 1 — design system, public site, sign-in (done, merged)

### Done in Phase 1 (branch `phase-1/app-shell`)
- Flutter app `apps/app`: design tokens, light and dark themes, fonts (google_fonts, weight-matched
  Hindi/Telugu fallbacks), shared components, responsive shell (sidebar >= 1024 px, icon sidebar
  768-1023 px, bottom bar with raised New bill < 768 px), top bar with Help slot (screen IDs),
  dashboard with empty states, settings (theme, language, saved), placeholders, 404.
- English, Hindi and Telugu strings (ARB) with a language switch on every screen.
- Public site `apps/site` (Astro): home with animations, privacy, terms, 404, in all three
  languages, light/dark switch. Copy follows D5 (one-tap reminders).
- Tests: 8 Flutter widget tests, 12 site build tests. CI jobs added for both.
- Checked in the browser at 360, 768 and 1280 px, light and dark, all three languages.

### Done in Phase 1 (branch `phase-1/sign-in`)
- Contract: `POST /auth/session`, `GET /me`, `GET`/`POST`/`PATCH /business`, Firebase bearer
  security, error codes with field `details`. `POST /business` is new (D11; requirements doc updated).
- API: Firebase ID-token check (Admin SDK; emulator only outside production), `users` and `businesses`
  data layer (setup in one transaction, one business per owner, every lookup by owner), GSTIN checks
  (format, check digit, state) in `src/domain/gst.ts`, zod validation, Redis rate limit on sign-in
  (30 per 10 min per account), CORS allowlist, phone and token redaction in logs.
- App: Google sign-in (popup on web; full-page redirect when the browser blocks popups), session state, sign-in gate (`/loading`, `/login`, `/setup`,
  deep links kept), login page, three-step setup (state names in three languages, GSTIN checked on the
  device), sign out (profile menu and Settings → Account). Dart client from the contract.
- Local sign-in uses the Firebase Auth emulator (`firebase.json`, `npm run dev:auth`, demo project).
- Tests: API 37 unit tests (GSTIN, sign-in, setup, validation, isolation, CORS, settings) plus
  integration tests of the MongoDB store (pass in CI); Flutter 21 tests (gate, login, setup, sign out,
  360 px Telugu, JSON types the Dart client sends).
- Run end to end on 2026-12-11 against MongoDB Atlas (M0, Mumbai, database `invoicepal_dev`; transactions
  work) and Upstash Redis (Mumbai, TLS), with the Auth emulator and the app in debug mode: sign-in by
  redirect, setup (wrong GSTIN check digit caught, valid one saved), dashboard, reload keeps the session,
  sign out. The saved user and business were read back from Atlas. Login and setup screens checked at
  360 px (Telugu, light), 768 px (Hindi, dark, with error messages) and 1280 px (English, dark).
- Fixes found by that run: `acceptTerms` in the contract is now a plain boolean (`const: true` made the
  Dart client send the string "true", so setup was refused); setup shows "not saved" for any refused
  field; emulator mode gives Firebase an `authDomain` (needed by the redirect).

### Next in Phase 1
- Real Firebase project for staging (team task), then its web config as `--dart-define`s.
- Native-speaker review; final privacy and terms text.

### Known issues (Phase 1)
- Hindi and Telugu text (app and site) needs review by native speakers.
- Privacy and terms are drafts: need contact details and a review before public launch.
- Fonts load from Google Fonts at runtime; bundling for offline use is Phase 7.
- `npm audit`: 4 moderate advisories in Astro's dependencies (build-time only).
- MongoDB integration tests and `docker compose` are not run on this machine (drive C: is full, so
  Docker Desktop cannot install); CI runs the integration tests. Local runs use Atlas and Upstash.
- A release build (`flutter build web`) with the Auth emulator showed a blank page after the redirect
  back; the same code in debug mode works. Not yet checked with a real Firebase project. (Popup sign-in
  in a release build works: the e2e test uses it.)
- Hindi and Telugu state names and setup strings need the native-speaker review too.
- The API upserts the user on every signed-in request (simple, one write per request); revisit if it shows up in load.

## Phase 0 — foundations

### Done
- UI mockups approved (design canvas linked in README).
- Free-tier stack decided (D2, D3, D4, D5, D8, D10 changed on 2026-12-10 for a zero budget).
- Repo layout, root tooling, `.env.example`, `CLAUDE.md`, decision files.
- Local Docker Compose: MongoDB 8 as a single-node replica set (transactions), Redis 8 with
  persistence and `noeviction`.
- OpenAPI 3.1 contract with health and readiness endpoints and the shared error shape; lints clean.
  Dart client generated from it with `openapi-generator` (dart-dio).
- API skeleton (Express 5, TypeScript strict): request IDs, pino logs with redaction, Sentry (off
  unless `SENTRY_DSN` is set, no customer data sent), `/v1/health`, `/v1/ready`, 404 and error
  handling, graceful shutdown.
- Worker skeleton (BullMQ): system queue with a `ping` test job; `npm run worker:ping` sends one.
- One Docker image for both processes.
- Tests: unit (HTTP layer, config, contract match) and integration (real MongoDB and Redis via
  Testcontainers: readiness, transactions, a queue job end to end).
- GitHub Actions CI: lint, typecheck, unit and integration tests, Docker build, contract lint, Dart
  client generation and analysis.

### Next in Phase 0
- Open the free accounts (team task): Oracle Cloud, MongoDB Atlas, Cloudflare, Firebase, Groq,
  Google AI Studio, OpenRouter, Sentry, GitHub Student Pack.
- Staging: `infra/` setup script for the Oracle server, Compose file for staging, Cloudflare Tunnel,
  nightly backup to B2, and a CI deploy job. Written once the Oracle account exists.
- Collect sample bills and voice notes for the Phase 3 eval.

### Known issues / not yet verified
- Dart client: generated, built and analyzed locally with Dart 3.14.2 (no errors).
- Integration tests and `docker compose` have not yet been run on this machine (Docker Desktop was
  being installed). CI runs them on every push.
- `docs/gst-invoice-fields.md` is written in Phase 2, with the CA review of D7.
