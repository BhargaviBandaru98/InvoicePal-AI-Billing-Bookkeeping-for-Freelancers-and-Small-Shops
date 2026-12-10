# D3 · AI model provider

**Decision (2026-12-10):** our own bill parser first, then an AI router over free tiers
(Groq, Cloudflare Workers AI, OpenRouter free models, Gemini free with names masked). Every reply
must match one extraction schema, checked with zod.

**Why:** no budget, and no single free tier is large enough alone. The router uses each provider
until its limit, then moves to the next. Gemini's free terms allow Google to use the data, so it only
receives text with customer names, phone numbers and GSTINs replaced by placeholders, and it is last
in the order.

**Later:** Claude (`claude-opus-5-5`) is added at the top of the chain when there is budget.
The Phase 3 eval sets the accuracy bar per provider.

**Replaced:** Anthropic Claude as the only model.
