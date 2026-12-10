# D8 · Hosting

**Decision (2026-12-10):** one Oracle Cloud Always Free server (Ampere, 2 CPUs, 12 GB RAM) in
Hyderabad or Mumbai running Docker Compose behind Cloudflare Tunnel. API and worker run as separate
containers from one image. MongoDB Atlas free cluster (Mumbai), Cloudflare R2 for files,
Cloudflare Pages for the site and web app.

**Why:** no budget. Enough room for the API, worker, Redis and Chromium; data stays in India; the
tunnel means the server has no open ports.

**Risk:** Oracle can reclaim a free server that stays nearly idle for 7 days. The setup script and
nightly backups rebuild everything on another server.

**Later:** the same Docker images move to a paid host without code changes.

**Replaced:** AWS ECS Fargate.
