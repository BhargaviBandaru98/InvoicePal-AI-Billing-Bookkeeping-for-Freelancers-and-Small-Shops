import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Integration tests start real MongoDB and Redis containers.
    testTimeout: 120_000,
    hookTimeout: 180_000,
  },
});
