# D26 · Telling the owner that reminders are waiting

**Decision (2026-12-12):**
- **One notification a day at most, at 9 am in India**, through Firebase Cloud Messaging (free, FR-4.2). It goes out
  only on a day when a new reminder has become due, and counts every reminder waiting: "Reminders to send: 3". A shop
  with nothing new that day hears nothing, so old reminders the owner left alone do not repeat every morning; they stay
  on the dashboard.
- **It names nobody.** No customer, amount or shop is in the text, as it shows on a locked screen and passes through
  Google. A tap opens the list of reminders.
- **The owner turns it on per device** in Settings. The browser's permission question comes only after that tap, never
  on opening the app. Signing out turns it off on that device. The text is in the app language of the device.
- **`devices` collection:** one row per Firebase Installation ID, with the business and the language. Firebase now uses
  this ID in place of the older registration token. A device belongs to one business; the last one to turn
  notifications on there has it. `POST /v1/devices` saves it. There is no call to remove one: the app ends the
  registration at Firebase, and the server deletes a device as soon as Firebase says it is gone.
- **Two jobs on the `system` queue** (a queue of its own would spend more of the free Redis quota while idle):
  `reminders.sweep` runs at 9 am and adds one `reminders.notify` job for each business with a device. The job's ID holds
  the business and the date, so a repeated sweep never tells a shop twice. A sweep that could not run before 8 pm is
  skipped, as nothing can be sent then (FR-4.3).
- **A second exception to "every query adds `businessId`"** (the first is D23): the sweep reads the IDs of businesses
  that have a device, and saving a device takes it from the business that had it. Both are in `data/devices.ts`.
- **Our own small background script** (`apps/app/web/firebase-messaging-sw.js`) shows the notification, instead of
  Firebase's. It needs no Firebase settings, so they stay in one place, the app's build. It has to keep the name and
  place Firebase looks for: at the site's root address Flutter's loader would remove it.
- **Off until it is set up.** The worker needs `FIREBASE_SERVICE_ACCOUNT_FILE` (a secret key file, never in the repo)
  and the app `FIREBASE_VAPID_KEY` (public). With the local sign-in emulator there are no notifications, as Firebase
  has no emulator for them.

**Why:** reminders need the owner to act, and nobody opens a billing app to see whether there is something to do. One
message at the hour from which reminders may be sent is enough; one per bill would be noise.

**Not decided here:** notifications for a finished draft and low stock; Android and iOS (web first). On an iPhone they
work only when the site is added to the home screen; the switch stays hidden where the browser cannot do it.
