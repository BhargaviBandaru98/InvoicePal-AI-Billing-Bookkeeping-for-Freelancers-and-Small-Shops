# Rules for AI coding sessions

Read `docs/STATUS.md` first. The requirements doc (link in README) is the source of truth for scope;
`docs/decisions/` records every decision.

## Scope
- Build only what the current phase in STATUS.md needs. No extra features, libraries or abstractions.
- A change to a decision updates `docs/decisions/` and the requirements doc together.
- Update `docs/STATUS.md` at the end of every working session: what was built, what is next, known issues.

## Code
- Never guess a library API: read the installed package's types or docs first.
- TypeScript strict mode; no `any`; validate every input with zod.
- Money is integer paise, never floats. GST maths lives in `src/domain` as pure, unit-tested code.
- Every database query goes through the data layer that adds `businessId`.
- The API contract (`packages/contract/openapi.yaml`) changes first; the server and the Dart client follow.
- AI models never get tools, never get customer phone numbers, and their output is checked by a schema.
- Logs never contain tokens, passwords or customer phone numbers.

## Before you say it is done
- `npm run lint`, `npm run typecheck`, `npm test` pass; integration tests pass when Docker is available.
- Say plainly what was not run or not verified.
