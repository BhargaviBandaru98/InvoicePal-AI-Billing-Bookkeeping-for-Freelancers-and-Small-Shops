# Status

_Last updated: 2026-12-11_

## Current phase: Phase 2 — masters (in progress)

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

### Next in Phase 2
- Next branch: manual invoice (GST maths in `src/domain`, numbering per financial year, draft, issue,
  cancel), stacked on this one.
- Requirements doc updated for D12 (FR-3.1, FR-3.2, `PUT` in the API table, data model, decision row).

### Known issues (Phase 2)
- `PATCH /business` cannot clear a field from the Dart client (D12); move to `PUT` with business settings.
- CA to confirm the UQC for services and the 0.25% and 3% rates.
- New Hindi and Telugu strings need the native-speaker review.
- Integration tests for the masters run only in CI (no Docker here).

## Phase 1 — design system, public site, sign-in (done; PRs open)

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
  back; the same code in debug mode works. Not yet checked with a real Firebase project.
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
  nightly backup to R2, and a CI deploy job. Written once the Oracle account exists.
- Collect sample bills and voice notes for the Phase 3 eval.

### Known issues / not yet verified
- Dart client: generated, built and analyzed locally with Dart 3.14.2 (no errors).
- Integration tests and `docker compose` have not yet been run on this machine (Docker Desktop was
  being installed). CI runs them on every push.
- `docs/gst-invoice-fields.md` is written in Phase 2, with the CA review of D7.
