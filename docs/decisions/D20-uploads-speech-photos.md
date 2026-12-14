# D20 · Voice notes and photos: signed uploads, speech-to-text and photo reading

**Decision (2026-12-12):**
- **Signed uploads.** `POST /v1/uploads` takes `{kind, contentType, size}` and returns a link that works for 15
  minutes, the headers the PUT must send, and a `fileKey`. The app PUTs the file straight to storage, so voice notes
  and photos never pass through the API. Allowed types: `audio/webm`, `audio/ogg`, `audio/mp4`, `audio/mpeg`,
  `audio/wav` for a voice note and `image/jpeg`, `image/png` for a photo, each at most 10 MB (FR-1.1). Keys are
  `captures/<businessId>/<kind>/<random>.<ext>`, so a key says whose file it is and its type. 60 links an hour per
  business.
- **The capture checks the file, not the link.** `POST /v1/captures` with `kind` audio or image and the `fileKey`
  checks that the key is this business's and of that kind, that the file is in storage, at most 10 MB and of the
  type it was signed for. Backblaze B2 accepted a PUT with another Content-Type in a live check, so this check, not
  the signature, is what keeps a wrong file out. The file stays with the capture for audit (FR-1.6).
- **Bucket CORS.** One rule: PUT with a Content-Type header from `CORS_ORIGINS`, cached an hour; nothing else is
  open, and downloads still go through the API. `npm run storage:cors` shows the bucket's rules and the new one;
  `-- --apply` sets it. Set on the dev bucket on 2026-12-12.
- **Development without S3.** The local folder signs its own links to `PUT /dev-uploads` on the API (HMAC with a
  key made at start, the same checks of expiry and type). That route does not exist when files are in S3.
- **Speech-to-text (D4).** Groq Whisper `whisper-large-v3` (`GROQ_SPEECH_MODEL`), reported at 20 a minute and
  2,000 a day free, with its own counters in the same Redis quotas as D19. The app sends the language it is shown in
  (changed 2026-12-15, see below). Audio cannot be masked, so it goes only to providers that do not use our data; never to
  Gemini. Cloudflare Workers AI Whisper joins when it has a key.
- **A voice note needs AI.** It counts as one of the business's AI captures (D19). With AI switched off, not set up
  or used up for today, the capture fails as `ai_unavailable` and the owner types the bill; if nothing usable is
  heard after one retry, it fails as `transcription_failed`. While speech-to-text is out of quota, the job waits
  as in D19. The transcript is saved, so a job that runs again does not send the note twice, and shown to the owner.
  From the transcript on, the bill is read like a typed one: our parser, then the AI router if the parser is not sure.
- **Photos.** A photo goes to a model that reads images, only on a provider that does not use our data and only
  when a vision model is set (`GROQ_VISION_MODEL`, `OPENROUTER_VISION_MODEL`; none by default, as free vision
  models come and go; on 2026-12-12 `GROQ_VISION_MODEL=qwen/qwen3.8-27b` read a made-up printed bill right). Its
  reading is checked as in D19. With no such provider, AI off or the day's AI captures used, the capture is ready with no reading and the owner enters the bill from the photo. On-phone OCR (ML Kit, in the
  requirements' router table) comes with the Android and iOS app; the web app has none.
- **Extractor v3.** Steps `transcribe` (90 s), `extract`, `readWithAi` and `readPhoto` (60 s), each tried once
  more on failure. The text router and speech share one fallback loop (`tryInOrder`).

**Why:** FR-1.1's voice and photo captures on free tiers with the least code: files skip the API, every file is
checked before an agent reads it, no audio or photo goes to a provider that may use it, and a capture is never lost
when AI is off or busy.

**Not decided here:** removing uploads that never became captures (a B2 lifecycle rule, with the staging bucket),
checking a file's bytes against its type, and the two-minute limit on a voice note, which the app's recorder keeps.

**Changed (2026-12-15): the language of a voice note.** Until now Whisper found the language itself, and it wrote a
Telugu note down in Tamil letters, which no item or customer matches.
- `POST /v1/captures` takes an optional `language` for a voice note: what the app is shown in.
- Whisper still finds the language first. Always naming the app's was tried on the owner's own notes and spoiled the
  ones spoken in English: they came back in Telugu letters, one without its quantity.
- The note is heard once more in a named language when the one found is not ours, or when Whisper is unsure (average
  log probability below -1, its own default) and the app is in Hindi or Telugu. The name is the app's language; with
  the app in English or not saying, Telugu after Tamil, Kannada or Malayalam, and Hindi after any other. That second
  call is not counted in our own quota.
- The model is `whisper-large-v3` in place of `whisper-large-v3-turbo`: on the owner's Telugu notes it spelled more
  words right. The free limits are reported the same.
- Six short notes are no measure of accuracy; voice still has no figure (D24).
