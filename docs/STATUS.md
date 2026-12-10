# Status

_Last updated: 2026-12-10_

## Current phase: Phase 1 — design system, public site, sign-in (in progress)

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

### Next in Phase 1
- Google sign-in and business setup (needs the Firebase project).
- "Sign in" and "Get started" on the site point to `/app` until `/login` exists.

### Known issues (Phase 1)
- Hindi and Telugu text (app and site) needs review by native speakers.
- Privacy and terms are drafts: need contact details and a review before public launch.
- Fonts load from Google Fonts at runtime; bundling for offline use is Phase 7.
- `npm audit`: 4 moderate advisories in Astro's dependencies (build-time only).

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
