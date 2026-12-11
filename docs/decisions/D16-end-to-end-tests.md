# D16 · End-to-end browser tests

**Decision (2026-12-11):**
- **What they cover.** The main flows the requirements doc names, through the real app in a real browser:
  sign in and set up a business, add a customer and an item, make and issue a bill, share it (message, customer
  page, PDF), record payments until the bill is paid, the customer's ledger and statement, and the dashboard
  figures. Voice and photo bills are added in Phase 3, reminders in Phase 4.
- **Tool.** Playwright's test runner (`@playwright/test`) in the `e2e/` workspace, TypeScript strict like the API.
  It drives the installed Google Chrome (`channel: 'chrome'`), so no browser is downloaded. Flutter web draws on a
  canvas; the tests switch on its accessibility tree and find controls by role and label, as a screen reader would.
- **What they run against.** The release web build, the real API and worker, the Firebase Auth emulator, MongoDB
  and Redis. `e2e/services.ts` starts the tests' own API (:8181), worker and app server (:8191) on a separate
  database (`invoicepal_e2e`) and queue prefix (`QUEUE_PREFIX=e2e`), so a run never touches development data or
  shares jobs with a running worker. PDFs go to a local folder, never to the S3 storage. Each run signs in as a new user, so
  runs do not depend on each other and nothing has to be wiped first.
- **Where.** In CI on every pull request (job "End-to-end (browser)", MongoDB and Redis from `docker-compose.yml`),
  and locally with `npm run test:e2e` after building the app for the test ports (see `e2e/playwright.config.ts`).
  A failing CI run keeps the Playwright report and trace for 7 days.

**Why:** the requirements doc asks for end-to-end browser tests of the main flows; widget tests use fakes and
cannot catch a wrong contract, a missing CORS header, a worker that never answers or a screen showing stale data.
Playwright runs on Node like the rest of the tooling, works with the Chrome already on the machine and on GitHub's
runners, and keeps a trace of every failure.

**Open:** the local database is Atlas, so each local run leaves its test shop in `invoicepal_e2e` (a few KB); wipe
that database now and then. Flutter's accessibility labels are what the tests find controls by, so a renamed
label breaks a test on purpose.
