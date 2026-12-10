# Status

_Last updated: 2026-12-10_

## Current phase: Phase 0 — foundations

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
