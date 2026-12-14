# Put the demo online (Render and Firebase)

Why these two: [D37](decisions/D37-render-demo-host.md). If a step asks for a card, stop.

## 1. MongoDB Atlas (once)
Render has no fixed address: Atlas → Network Access → Add IP address → **Allow access from anywhere**. The database password
is then the only lock, so it must be long and random.

## 2. The server on Render (once)
1. Sign up at [render.com](https://render.com) with the GitHub account that owns this repo.
2. New → **Blueprint** → choose this repo. Render reads `render.yaml`.
3. It asks for the secret values. Copy each one from your own `.env`: `MONGODB_URI`, the five `S3_` values and the three AI
   keys. Never put them in a file here, in an issue or in a chat.
4. Deploy. The first build takes several minutes. Then `https://<your address>.onrender.com/v1/health` shows `"status":"ok"`.

Later, each merge to `main` deploys by itself once CI passes.

## 3. The web app on Firebase (after every change to the app)
Build it with the server's address and the project's web settings (Firebase console → Project settings → Your apps):

```sh
cd apps/app
flutter build web --release --dart-define-from-file=<your settings file>.json
cd ../..
npm run build --workspace apps/site
node -e "fs.cpSync('apps/site/dist','apps/app/build/web',{recursive:true,filter:f=>!/dist.(index.html|404.html|_headers)$/.test(f)})"
npx firebase-tools login
npx firebase-tools deploy --only hosting --project invoicepal-f8de7
```

The `node` line adds the Terms and Privacy pages next to the app.

The settings file, kept out of Git, has `API_BASE_URL` (`https://<your address>.onrender.com/v1`), `FIREBASE_API_KEY`,
`FIREBASE_APP_ID`, `FIREBASE_SENDER_ID`, `FIREBASE_PROJECT_ID` and `FIREBASE_AUTH_DOMAIN`.

## 4. Photos and voice notes (once)
The B2 bucket must accept uploads from the web app's address: put it in `CORS_ORIGINS` and run `npm run storage:cors -- --apply`.

## Keep it awake
An UptimeRobot monitor (type HTTP(s), every 5 minutes) on `https://<your address>.onrender.com/v1/health`. This uses almost all
of Render's 750 free hours a month, which every free web service in the workspace shares. Without it, open that page two
minutes before a demo.

## If the database refuses the server
"Could not connect to any servers in your MongoDB Atlas cluster": `0.0.0.0/0` must be **Active** under Network Access. It is
inactive while the cluster is paused: resume it, then deploy again in Render.
