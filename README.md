# InvoicePal

AI billing and bookkeeping for Indian freelancers and small shops: speak, type or photograph a bill
and get a GST-ready invoice, payment reminders, an expense log and a monthly summary, in English,
Hindi and Telugu.

- Requirements and build plan: <https://claude.ai/artifact/WULFQeYKQ3HCTSv3tzL7EP>
- UI design review: <https://claude.ai/artifact/Lp29eZ34uU2nAogKk9x1Eu>
- What is built and what is next: [docs/STATUS.md](docs/STATUS.md)
- Decisions: [docs/decisions](docs/decisions/README.md)

## Repository

```
apps/app/              Flutter app: web first, then Android and iOS (Phase 1)
apps/site/             Public website (Astro) (Phase 1)
services/api/          One Node codebase, two processes
  src/http/            Express API
  src/worker/          BullMQ worker
  src/agents/          Agent runtime and agents (Phase 3)
  src/domain/          GST maths, numbering, ledger (Phase 2)
  src/data/            Database access
packages/contract/     openapi.yaml: the single API contract
docker-compose.yml     Local MongoDB (replica set) and Redis
.github/workflows/     CI
docs/                  Status, decisions, design
```

## Run it locally

Needs Node 24 and Docker. On an Ubuntu laptop, with the app and a phone: [docs/run-on-ubuntu.md](docs/run-on-ubuntu.md).

```sh
npm install
cp .env.example .env
docker compose up -d          # MongoDB replica set + Redis
npm run dev:api               # http://localhost:8080/v1/health
npm run dev:worker            # in a second terminal
npm run worker:ping --workspace services/api   # sends a test job to the worker
```

## Checks

```sh
npm run lint
npm run typecheck
npm test                                              # unit tests
npm run eval:agents                                   # how well the agents read the test bills (D24)
npm run test:integration --workspace services/api     # real MongoDB and Redis (needs Docker)
npm run contract:lint                                 # OpenAPI file
npm run contract:dart                                 # generates the Dart client into packages/api_client_dart
```
