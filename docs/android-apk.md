# The Android app on a phone

It is the same app as the web one, connected to the live server ([D37](decisions/D37-render-demo-host.md)).

## Once
1. Firebase console → Project settings → Your apps → Add app → **Android**. Package name `in.invoicepal.invoicepal_app`,
   SHA-1 `FD:DA:43:1F:11:D0:75:74:00:7C:A7:F4:ED:D6:B7:70:DD:DF:82:05` (the signing key's; not secret). `google-services.json` is
   not needed.
2. Put the App ID it shows in GitHub: Settings → Secrets and variables → Actions → Variables → `FIREBASE_ANDROID_APP_ID`.
   `GOOGLE_WEB_CLIENT_ID` is there too: the client of type 3 in `google-services.json`.

## Each new version
1. GitHub → Actions → **Android APK** → Run workflow.
2. Open the finished run on the phone, download `invoicepal-apk`, unzip it and open `app-release.apk`. Android asks once to
   allow apps from that source.

## The signing key
Phones accept an update only when the same key signed it, so losing the key means uninstalling the app to update it. GitHub has
it as the secrets `ANDROID_KEY_P12` and `ANDROID_KEY_PASSWORD`, which cannot be read back. The owner keeps the originals in a
safe place outside this folder: `invoicepal.p12` and its password.
