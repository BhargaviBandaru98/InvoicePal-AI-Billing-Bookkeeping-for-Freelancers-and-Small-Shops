# D10 · Agent tracing

**Decision (2026-12-10):** our own Agent runs page built on the `agentRuns` collection, plus Sentry
for errors. No outside tracing tool.

**Why:** customer data stays on our server and database.

**Replaced:** OpenTelemetry traces to AWS X-Ray.
