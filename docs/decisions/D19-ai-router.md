# D19 · AI router: free providers, masking, quotas, daily limit and switch

**Decision (2026-12-12):**
- **Providers.** Groq → OpenRouter free models → Gemini free, in that order, each with its official SDK
  (`groq-sdk`, `@openrouter/sdk`, `@google/genai`) in one small adapter file. A key in `.env` turns a provider on;
  with no key, bills are read by our own parser only. Cloudflare Workers AI (D3) gets an adapter only when there is
  a key for it. The SDKs' own retries are off: the router does the fallback.
- **Models and limits** live in `services/api/src/ai/providers.ts`, set at the low end of what was reported in
  December 2026: Groq `openai/gpt-oss-120b`, 30 a minute and 100 a day (a cut to 100 a day was announced);
  OpenRouter `meta/muse-ember-1.1:free`, 20 a minute and 50 a day; Gemini `gemini-flash-lite-latest`, 5 a minute
  and 20 a day. `GROQ_MODEL`, `OPENROUTER_MODEL` and `GEMINI_MODEL` change a model without a release.
  `npm run ai:check` sends one made-up bill to each provider with a key and checks the reply against our schema.
- **Checked with real keys (2026-12-12).** OpenRouter no longer serves `openai/gpt-oss-120b` free; of its free
  models, the NVIDIA ones are refused by our "no data collection" setting, and `meta/muse-ember-1.1:free` passed.
  Its free pool is shared and often answers 429 ("rate-limited upstream"), which the router treats as a cool-down.
  Gemini is called on API version v1beta (the SDK's default v1 has no `-latest` models). Gemini Flash took 10 to
  29 s a reply, past the 20 s per call, so Flash-Lite (under 1 s, same reading) is the default. Prompt
  `extract-2` names the number words that look alike ("saat" 7, "saath" 60): with `extract-1`, Groq read "saath
  rupaye kilo" as 7. `extract-3` gives a note's bare price D17's meaning: "2 kg chawal 60" is ₹60 a kilo. With
  `extract-2`, Groq took it as ₹60 for the line (₹30 a kilo) and nothing was highlighted. A photo keeps the old rule, as a
  written bill has an amount column. The three models then gave the right rates on four made-up notes (10 of 12 calls
  answered), but Groq and Gemini did not lower the confidence of a bare price as asked, so it is not highlighted.
- **One call, one schema.** Every provider is asked for JSON (JSON mode; Gemini also gets the JSON Schema), with
  the `Extraction` JSON Schema in the instructions; every reply is checked by the same zod schema. The note is the
  user message and only data; the model gets no tools.
- **Masking.** Phone numbers are replaced with placeholders such as `[P1]` for every provider, so no model ever gets
  one. A provider whose free terms let it use our data (Gemini) also gets the business's customer names (also when a case
  ending is joined on, as in "Raviko" or "రవికి") and GSTINs as `[C1]`, `[G1]`; the reply's placeholders are put back with the
  owner's own words. Words of item names are never taken for a name. A name the business never saved can still get
  through, which is why that provider is last.
- **Quotas in Redis**, shared by every worker: calls per minute and per day (UTC day) per provider. A 429 puts the
  provider on cool-down for its Retry-After, or 60 s; three errors, time-outs or bad replies in a row switch it off
  for 5 minutes. Each provider call has 20 s; the whole step 45 s.
- **Fallback.** A limit, an error, a time-out or a reply that fails the schema moves to the next provider; each
  failed call is saved in `agentRuns` with its provider and model, so the eval can compare providers. If every
  provider fails, the step is tried once more with the error; after that the owner finishes the parser's reading.
- **All busy.** When every provider that is not switched off is out of quota or cooling down, the job goes back in
  the queue until the earliest reset (BullMQ `moveToDelayed`, which does not use up an attempt). The capture shows
  `aiBusyUntil` meanwhile, with our parser's reading, so the owner can finish it by hand.
- **Extractor v2.** Step `extract` (our parser, D17), then, only for a bill the parser is not sure of, step
  `readWithAi` through the router. The model's reading is sure when the customer and every item match the
  business's lists (≥ 0.85, D17) and nothing is below 0.75 confidence; the owner's choice of sale or expense is
  kept. The prompt version is saved on each run. `extractedBy` (parser or ai) is kept on the capture so a
  rerun skips a step that is done; it is not in the API.
- **Daily AI capture limit** (requirements section 7): each business may send 20 captures a day to the AI
  (`AI_DAILY_CAPTURE_LIMIT`), counted once per capture by the day in India, in Redis. Over the limit, the parser's
  reading is kept. `GET /v1/ai/usage` gives `enabled`, `limit`, `used` and `left` for the app.
- **AI capture switch:** `AI_CAPTURE_ENABLED=false` sends nothing to a model; our parser and manual billing work as
  before.

**Why:** the requirements' AI router (section 7) and D3 with the least code that keeps every promise: no paid
provider, no phone number to any model, no customer name to a provider that may use it, every reply checked,
every call traced, and a busy day that delays a capture instead of losing it.

**Not decided here:** the accuracy bar per provider (the Phase 3 eval), Claude at the top of the chain (when there
is budget, D3), photos and speech-to-text (with the uploads branch, D4).
