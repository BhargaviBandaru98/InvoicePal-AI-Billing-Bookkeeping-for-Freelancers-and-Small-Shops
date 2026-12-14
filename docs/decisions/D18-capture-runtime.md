# D18 · Capture runtime: captures, jobs and the agent runner

**Decision (2026-12-12):**
- **API.** `POST /v1/captures` saves a capture with status `queued` and returns it at once; `GET /v1/captures/:id`
  is what the app polls (about every 1.5 s). This branch takes typed text only (`kind: text`, up to 1,000
  characters, Sale or Expense); audio and photos join with the signed uploads. `POST` needs an `Idempotency-Key`:
  a repeat returns the first capture, so a retried or offline-queued request (FR-10.2) never makes two.
- **Job.** One `capture.process` job per capture on its own queue, with the capture's ID as the job ID, so one
  capture never runs twice at once. The job is added after the capture is saved; a repeat `POST` of a capture
  still `queued` adds it again (the same ID is ignored if it is there), so a lost add heals itself.
- **Agents.** `defineAgent({ name, version, steps })`. Each step names the capture step the app shows, its input
  and output schemas (zod), its timeout and its retries. The runner checks the input and the output against the
  schemas, stops a step at its timeout, gives a retry the previous error, and saves one `agentRuns` record per
  attempt: agent, version, step, captureId, model, promptVersion, output, tokens, costPaise, durationMs, error.
  `captures.step` is written before each step starts; this drives the progress screen.
- **Extractor v1** is one step, `extract` (shown as `extracting`, 45 s, 1 retry), running our own parser (D17)
  on the business's customer and item names. A bill the parser is sure of is `ready` with `sure: true`; one it
  is not sure of is `ready` with `sure: false` and the parser's partial draft, which the owner finishes by hand
  until the AI router takes those captures.
- **Survives a crash.** Each step's output is saved on the capture before the next step starts; a job that runs
  again (worker crash, stalled job, retry) skips saved steps, and a capture already `ready` or `failed` is left
  alone. The job has 3 attempts with back-off for database or Redis errors; on the last failed attempt the
  capture is marked `failed` (`processing_failed`). A step that still fails after its own retries marks the
  capture `failed` (`extraction_failed`); the owner then types the bill by hand.
- **Later, with the AI router:** the daily AI capture limit (20 per business) and the switch that turns AI
  capture off. They gate model calls, and nothing in this branch calls a model.

**Why:** the requirements' capture workflow (section 7) with the smallest runner that keeps its promises: progress
the owner can see, no step paid for twice, no capture run twice, every model call traceable (D10).
