# D14 · Invoice PDF, customer page and WhatsApp share

**Decision (2026-12-11):**
- **One template, two outputs.** The same HTML template (`services/api/src/render/`) makes the
  customer's invoice page and the PDF, so the two can never disagree. It carries every Rule 46 / Rule 49
  field in `docs/gst-invoice-fields.md`. All text in it is escaped.
- **₹50,000 rule (Rule 46(e)):** Issue refuses a tax invoice with a taxable value of ₹50,000 or more
  to a buyer without a GSTIN unless a customer with an address is chosen (no walk-in at that size).
- **Language:** the bill's language is copied on Issue: the customer's preferred language, or the shop's
  bill language for a walk-in sale (FR-8.2). The owner can share in another language; the link then
  carries `?lang=`. Labels exist in English, Hindi and Telugu (FR-8.1); names, addresses and item names
  are printed as typed. Dates are DD-MM-YYYY and money is ₹1,23,456.00 (FR-8.3).
- **Fonts:** Noto Sans, Noto Sans Devanagari and Noto Sans Telugu from the `@fontsource` packages, served
  by the API at `/assets/` for the page and embedded in the PDF, so Hindi and Telugu render the same on every machine
  and the customer's browser never calls a font CDN.
- **PDF on the worker:** Issue puts a `pdf` job on the queue for the bill's language; sharing in another
  language adds a job for that one. The worker renders with headless Chromium through `puppeteer-core`
  (one shared browser, no network: the page may load only its embedded data) and stores
  `invoices/{businessId}/{invoiceId}/{status}-{lang}.pdf`, so a cancelled bill's PDF is a new file and an
  old job can never overwrite it. Chromium is not downloaded by npm: `CHROME_PATH` points at an installed
  one (Chromium in the Docker image, Chrome or Edge on a developer's machine). In the Docker image
  `CHROME_NO_SANDBOX=true`, because Chromium's sandbox cannot start under Docker's default profile; the page
  it renders is our own escaped template with the network blocked. Jobs have a fixed ID per bill, status and
  language, so a repeat while one is waiting does nothing; a job that used up its retries is cleared when the
  PDF is asked for again.
- **Storage (changed 2026-12-11):** any S3-compatible service through the S3 API (`@aws-sdk/client-s3`),
  set by five `S3_` settings (endpoint, region, key, secret, bucket); now **Backblaze B2**, region EU Central,
  private bucket with its default encryption switched on, an application key limited to that bucket. The API streams the PDF to the customer, so the
  bucket is never public. Until the settings are set, development uses a local folder; production refuses to
  start without them. The client sends only the checksums S3 requires, since not every S3-compatible service
  takes the SDK's newer extra ones. Stored files are in the EU, not India, unlike D8's wish; MongoDB (the
  source of truth) stays in Mumbai. The privacy page says so.
  *Was:* Cloudflare R2. Changed because R2 needs a Visa, Mastercard or credit card on file and the owner has
  only a RuPay debit card; B2's free 10 GB needs no card. B2's free tier allows 2,500 file downloads a day
  (enough for development, tests and the demo); a public launch moves to a paid plan or back to R2 by changing
  the five settings only.
- **Customer link:** `/i/{token}` on the API, no sign-in. The token is 32 random URL-safe characters made
  on Issue and kept for the life of the bill (the owner chose "always works"). A cancelled bill shows a
  clear Cancelled banner and its PDF is made again with a Cancelled stamp. The page is `noindex`, sends no
  referrer, allows no scripts, and is rate-limited per IP (60 a minute). The token never reaches the logs:
  request addresses and the Referer header (Chrome sent the page address with its font requests even with
  the no-referrer header) are logged with `/i/***`. A PDF not made yet answers 202 with a page that reloads
  itself and asks the worker for it. Finding a bill by token is the one lookup not
  started from a signed-in business; the store returns the bill with its business ID and everything after
  that is scoped as usual.
- **Share:** `POST /v1/invoices/{id}/share` (issued, part-paid or paid bills; a cancelled bill is not shared
  again, though its old link keeps working) returns the link, a
  prefilled message in the chosen language and a `wa.me` link: to the customer's WhatsApp number when the
  master has one, otherwise without a number so the owner picks the chat (FR-2.8, web). The number is never
  logged. Mobile sends the PDF through the share sheet in Phase 7.
- **The app** fetches the link when the Share dialog opens and again when the language changes, so the
  WhatsApp button opens `wa.me` straight from the tap (a browser blocks a new tab opened after a network
  wait). A Copy link button is there for shops without WhatsApp on the computer.
- **Amount due** on the page is the total until payments arrive (next branch), and 0 for a cancelled bill.

**Why:** the requirements fix Puppeteer, object storage and a public link but not the language rules, how fonts are
loaded, how long a link lives, or what a cancelled bill's link shows.

**Open:** the CA confirms the field checklist, the "computer-generated, no signature needed" line and the
composition-scheme wording.
