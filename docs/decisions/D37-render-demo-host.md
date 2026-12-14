# D37 · The demo runs on Render and Firebase Hosting

**Decision (2026-12-14), Render asked for by the owner:**
- **Server: one free web service on Render** (Singapore), from the same Docker image. Its free plan has no background
  worker, so the API and the worker share one process: `node dist/all.js`. On a bigger host they run apart as before.
- **Redis: Render's free Key Value**, reachable only from inside Render. It keeps nothing when it restarts, so a job
  waiting at that moment is lost; the limits counted in it start again.
- **Web app: Firebase Hosting**, in the same project as the sign-in, at `https://invoicepal-f8de7.firebaseapp.com`. Google
  sign-in by redirect needs the app and the sign-in page on one address, and there they are.
- Database and files stay on MongoDB Atlas and Backblaze B2. Settings: `render.yaml` and `firebase.json`; secrets are typed in
  Render's dashboard. Steps: `docs/deploy-render.md`.

**Why:** Oracle (D8) asks for a card, and the owner chose Render over Azure for Students.

**What it costs us:**
- 512 MB and 0.1 CPU: slow, above all the first PDF. Chromium now closes after a minute without work.
- It sleeps after 15 minutes without a visitor and takes about a minute to wake, so the app waits up to 90 s for an answer.
  While it sleeps no job runs: no reminder notifications, and the 3 am deletion (D36) runs only if it is awake.
- Render says not to use its free plan for production. **It is for the demo only;** real shops need a paid server.

**Check in CI:** the image runs with Render's memory and CPU, starts the API and worker, and makes a PDF
(`services/api/scripts/small-host.sh`).
