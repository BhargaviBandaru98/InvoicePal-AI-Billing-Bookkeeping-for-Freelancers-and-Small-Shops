import { defineConfig } from 'astro/config';

// Static site: home, privacy, terms and 404. /login, /setup and /app/... are the Flutter app.
export default defineConfig({
  output: 'static',
  trailingSlash: 'never',
  build: { format: 'file' },
  // Bundle Astro's own cookie@2: the npm workspace hoists Express's cookie@0.7 to the root, and the
  // prerender bundle would otherwise import that one and fail.
  vite: { environments: { prerender: { resolve: { noExternal: ['cookie'] } } } },
});
