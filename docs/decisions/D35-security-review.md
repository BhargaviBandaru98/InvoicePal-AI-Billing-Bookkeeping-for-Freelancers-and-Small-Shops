# D35 · Security review before launch

**Reviewed (2026-12-12), by the developer's AI assistant, against the OWASP Top 10 (2021):** the API, the worker, the
data layer, uploads, logs and the web pages. This is not an outside penetration test.

**Found and fixed**, each with a test that failed before (`services/api/test/unit/security.test.ts`):

| Found | Now |
|---|---|
| A search was written to the server log with its text, which can be a customer's phone number | Only the path is logged |
| An upload link did not hold the file's type and size: one link could store a file of any size | Storage refuses any other type or size (tried on the real bucket) |
| Only sign-in, uploads and the bill pages had a limit | 300 requests a minute per account on every route; 120 captures an hour per shop |
| If the server stopped between two Redis commands, an account could stay blocked for good | The block always ends |
| With Redis down, limited routes failed | The request goes through and the problem is logged: billing does not depend on the counter |
| A request that cannot be read (a broken address, an unknown charset) counted as our own fault (500) | 400 or 415, and no error report |
| No safe headers on API answers, the app or the site | `nosniff`, HSTS, no framing, and API answers are never cached |

**Checked and in order:**
- **Access (A01):** every database query carries the business ID, except the recorded ones (D23, D26) and the customer's
  link (D14). The new test takes its routes from the contract: each one refuses a missing or false sign-in, and each one
  that takes an ID answers "not found" to another shop. A new route fails the test until it is covered. The MongoDB
  stores have the same check in the integration tests.
- **Secrets and links (A02):** customer links have 192 random bits; secrets are only in the environment.
- **Injection (A03):** every input is checked by zod; searches are escaped; the PDF page is escaped and loads nothing
  from outside; a CSV cell cannot run as a formula. AI models have no tools and their output is checked.
- **Set-up (A05):** production refuses to start with the sign-in emulator or without S3 storage.
- **Sign-in (A07):** Firebase tokens are verified on every request. A blocked account can go on for up to one hour,
  until its token ends. Accepted.
- **Libraries (A06):** `npm audit` has no high or critical finding. The 4 moderate ones in what ships are in the tool
  that builds the static site, the rest in test tools; neither runs on the server.

**Not built, and needed before real shops:** the requirements promise data export and account deletion on request (DPDP
Act). There is no tool for either yet. How long bills must be kept first is a question for the CA.

**Left for the hosting step:** a limit per address before sign-in and the firewall (Cloudflare), backups and the restore
drill, alerts, and a check of the headers on the real addresses.
