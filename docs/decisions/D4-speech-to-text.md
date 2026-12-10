# D4 · Speech-to-text provider

**Decision (2026-12-10):** Groq Whisper (free) first, Cloudflare Workers AI Whisper as fallback,
behind one adapter. The owner can always type instead.

**Why:** the largest free speech-to-text allowance found. Audio is never sent to Gemini, because
names cannot be masked in audio.

**Later:** Sarvam AI (paid) if the Phase 3 eval shows Whisper is not accurate enough on mixed
Hindi–English speech.

**Replaced:** Sarvam AI first, Google Cloud Speech-to-Text as fallback.
