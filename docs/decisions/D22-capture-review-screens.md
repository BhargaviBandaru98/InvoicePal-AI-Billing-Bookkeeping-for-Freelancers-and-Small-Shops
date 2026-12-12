# D22 · App screens for capture and review

**Decision (2026-12-12):**
- **One capture screen, three ways in.** "New bill" offers Speak, Snap and Type (F1); each opens
  `/app/invoices/capture/<voice|photo|text>`. Typing is one line our parser or the AI reads; "Fill in the full form"
  is on every capture screen and opens the bill editor, so a bill never depends on AI. These are for
  sales; an expense starts from the Expenses page, by photo (D30).
- **Voice.** At most two minutes (it stops itself), recorded as 16 kHz mono 16-bit sound with the `record` package and
  wrapped as a WAV file in our own code (`wav.dart`, 44 bytes of header). WAV because every browser can make it the same
  way and the speech model takes it; two minutes are about 3.8 MB, under the 10 MB limit.
- **Photo.** Camera or library with `image_picker`; JPG or PNG of at most 10 MB, checked before the upload and not
  resized.
- **Upload.** The file goes straight to the signed link (D20) with a plain HTTP client, so the owner's sign-in token
  never reaches the bucket. A failed send can be tried again with the same idempotency key, and a file already
  uploaded is not sent twice.
- **Progress.** The screen asks for the capture every 1.5 s and ticks the steps: uploading, listening, reading,
  matching, checking GST, draft ready. While AI is busy it says until when (`aiBusyUntil`); after 90 s it says this is
  taking longer than usual (this also covers a job that died). Both offer the form. A capture that ended with no draft
  ticks nothing and says why.
- **AI left today.** The screens show the captures left (`GET /ai/usage`). With AI off or used up, voice and photo
  cannot be sent; a typed line still can, as our parser reads it.
- **Review is the bill editor**, not a second screen: the draft opens in place of the capture screen. A card on top
  shows what was said, written or photographed. Each flag (D21) is a message, in the owner's language, on the customer or
  line it is about, with a border in the accent colour. Choosing the customer, or "Choose item" on a line, clears its
  flags; choosing an item keeps the quantity, discount and price said. A reopened draft does not show flags its saved
  lines have answered, and shows no line flags once lines were added or removed, as they could land on the wrong line.

**Why:** FR-1.1 to FR-1.6 with one new screen; the owner checks and issues in the editor they already know. `record` and
`image_picker` are the only new packages: Flutter has no microphone or camera access of its own.

**Not decided here:** playing the note or showing the photo on the draft (needs a download link in the API); saving a
confirmed name as an alias; suggesting an HSN (D21).
