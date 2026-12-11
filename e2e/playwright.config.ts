import { defineConfig } from '@playwright/test';

// End-to-end tests of the main flows (D16): the built web app, the real API and worker, the Firebase Auth emulator,
// MongoDB and Redis. They start their own API (:8181), worker and app server (:8191) with services.ts, on a separate
// database ("invoicepal_e2e") and queue prefix ("e2e"), and drive the installed Chrome.
//
// Before running, build the app for these ports (from apps/app):
//   flutter build web --release --dart-define=API_BASE_URL=http://localhost:8181/v1 --dart-define=AUTH_EMULATOR=localhost:9099
// Then, from the repo root: npm run test:e2e
const ci = Boolean(process.env.CI);

export default defineConfig({
  testDir: 'tests',
  // One signed-in shop goes through the flows in order.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: ci ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:8191',
    channel: 'chrome',
    viewport: { width: 1280, height: 900 },
    // A control that never appears fails the step quickly instead of using up the whole test.
    actionTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      name: 'auth',
      command: 'npx --yes firebase-tools@15.39.0 emulators:start --only auth --project demo-invoicepal',
      cwd: '..',
      url: 'http://localhost:9099',
      // The developer's emulator is fine to share: every run signs in as a new user.
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      name: 'backend',
      command: 'node services.ts backend',
      url: 'http://localhost:8181/v1/health',
      reuseExistingServer: !ci,
      timeout: 120_000,
    },
    {
      name: 'app',
      command: 'node services.ts app',
      url: 'http://localhost:8191',
      reuseExistingServer: !ci,
    },
  ],
});
