# InvoicePal app (Flutter)

One app for web, Android and iOS. Flutter serves `/login`, `/setup` and `/app/...`; the public
pages are the Astro site in `apps/site`.

## Run it locally

Sign-in uses the Firebase Auth emulator with the demo project `demo-invoicepal`, so no Firebase
account is needed. The emulator needs Java 11 or newer.

```
# 1. Dart API client, generated from packages/contract/openapi.yaml (from the repo root)
npm run contract:dart
cd packages/api_client_dart && dart pub get && dart run build_runner build --delete-conflicting-outputs

# 2. Sign-in emulator (repo root; first run downloads firebase-tools). Its UI is on http://localhost:4000
npm run dev:auth

# 3. API (repo root; needs MongoDB and Redis, see .env.example)
npm run dev:api

# 4. App (apps/app)
flutter pub get
flutter run -d chrome --web-port 8090 --dart-define=AUTH_EMULATOR=localhost:9099
```

`--dart-define` settings (`lib/core/config.dart`):

| Setting | Default | Use |
|---|---|---|
| `API_BASE_URL` | `http://localhost:8080/v1` | The API |
| `AUTH_EMULATOR` | empty | `localhost:9099` for local development |
| `FIREBASE_API_KEY`, `FIREBASE_APP_ID`, `FIREBASE_SENDER_ID`, `FIREBASE_PROJECT_ID`, `FIREBASE_AUTH_DOMAIN` | empty | The real Firebase web app (staging, production) |
| `GOOGLE_WEB_CLIENT_ID` | empty | Android with the real Firebase only: the project's web client ID, for Google's account chooser |
| `FIREBASE_VAPID_KEY` | empty | The public key for web notifications (D26). Empty, or with the emulator: no notifications |
| `SITE_URL` | same site | Where the terms and privacy pages are |

## Checks

```
flutter analyze
flutter test
```

- Design tokens and themes: `lib/ui/tokens.dart`, `lib/ui/theme.dart`
- Shared components: `lib/ui/components.dart`
- Strings: `lib/l10n/app_en.arb`, `app_hi.arb`, `app_te.arb` (every key in all three)
- Shell and navigation: `lib/shell/`, routes and the sign-in gate in `lib/core/router.dart` (route names are screen IDs)
- Sign-in and session: `lib/core/auth.dart`, `lib/core/session.dart`, `lib/core/api.dart`
- Business setup: `lib/features/setup/`; GST state names in `lib/domain/states.dart`
