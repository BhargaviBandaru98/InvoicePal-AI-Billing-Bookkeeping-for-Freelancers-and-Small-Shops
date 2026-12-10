# D2 · Sign-in method

**Decision (2026-12-10):** Google sign-in through Firebase Authentication, free up to 50,000 monthly
users. The API verifies each Firebase ID token with the Firebase Admin SDK. The owner's phone number
is still saved for WhatsApp.

**Why:** the project has no budget. Phone OTP needs Firebase's paid plan and is billed per SMS;
every Android phone already has a Google account.

**Later:** phone OTP (paid per SMS) can be switched on without code changes.

**Replaced:** Firebase phone OTP.
