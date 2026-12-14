# D8 · Hosting

**Decision (2026-12-10):** one Oracle Cloud Always Free server (Ampere, 2 CPUs, 12 GB RAM) in
Hyderabad or Mumbai running Docker Compose behind Cloudflare Tunnel. API and worker run as separate
containers from one image. MongoDB Atlas free cluster (Mumbai), Backblaze B2 for files (EU; was Cloudflare R2, changed in D14 on 2026-12-11),
Cloudflare Pages for the site and web app.

**Why:** no budget. Enough room for the API, worker, Redis and Chromium; data stays in India; the
tunnel means the server has no open ports.

**Risk:** Oracle can reclaim a free server that stays nearly idle for 7 days. The setup script and
nightly backups rebuild everything on another server.

**Open (2026-12-11):** Oracle Cloud asks for a credit card (or a debit card that works like one) at
sign-up, and the owner has only a RuPay debit card. Decide the staging host again before it is needed.

**Demo (2026-12-14):** Render and Firebase Hosting, see [D37](D37-render-demo-host.md). The host for real shops is still open.

**Later:** the same Docker images move to a paid host without code changes.

**Replaced:** AWS ECS Fargate.
