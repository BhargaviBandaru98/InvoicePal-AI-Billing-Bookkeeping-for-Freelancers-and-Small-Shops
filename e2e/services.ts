// Starts what the end-to-end tests run against, apart from the developer's own processes:
//   node services.ts backend   API on :8181 and the worker, database "invoicepal_e2e", queues under "e2e"
//   node services.ts app       the built web app (apps/app/build/web) on :8191
// Settings come from the environment (CI) or the repo's .env (local); a value already in the environment wins.
// Secrets are never printed.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { parseEnv } from 'node:util';

const PORTS = { api: 8181, app: 8191, auth: 9099 } as const;
const root = resolve(import.meta.dirname, '..');

function backendEnv(): NodeJS.ProcessEnv {
  const file = join(root, '.env');
  const fromFile = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
  const env: NodeJS.ProcessEnv = { ...fromFile, ...process.env };

  const uri = env.E2E_MONGODB_URI ?? withDatabase(env.MONGODB_URI, 'invoicepal_e2e');
  // Files stay in a local folder, and no model reads photos, so a run never depends on a free quota.
  const unset = ['S3_ENDPOINT', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_BUCKET', 'GROQ_VISION_MODEL', 'OPENROUTER_VISION_MODEL'];
  for (const key of unset) delete env[key];
  return {
    ...env,
    // The app offers photos only when AI is on, and CI has no key. No model is called with this one.
    GROQ_API_KEY: env.GROQ_API_KEY || 'no-key',
    NODE_ENV: 'development',
    LOG_LEVEL: env.E2E_LOG_LEVEL ?? 'warn',
    PORT: String(PORTS.api),
    MONGODB_URI: uri,
    QUEUE_PREFIX: 'e2e',
    FIREBASE_PROJECT_ID: 'demo-invoicepal',
    FIREBASE_AUTH_EMULATOR_HOST: `localhost:${PORTS.auth}`,
    CORS_ORIGINS: `http://localhost:${PORTS.app}`,
    PUBLIC_BASE_URL: `http://localhost:${PORTS.api}`,
    // PDFs go to a folder of their own, never to the S3 storage.
    FILES_DIR: '.data/e2e-files',
    CHROME_PATH: env.CHROME_PATH || defaultChrome(),
  };
}

/** The same server with another database name, so the tests never touch the development data. */
function withDatabase(uri: string | undefined, name: string): string {
  if (!uri) throw new Error('MONGODB_URI is not set (in .env or the environment)');
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    throw new Error('MONGODB_URI could not be read as one address; set E2E_MONGODB_URI instead');
  }
  url.pathname = `/${name}`;
  return url.toString();
}

function defaultChrome(): string {
  if (process.platform === 'win32') return 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  if (process.platform === 'darwin') return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  return '/usr/bin/google-chrome';
}

function startBackend(): void {
  const env = backendEnv();
  const api = join(root, 'services', 'api');
  const children: ChildProcess[] = [
    spawn(process.execPath, ['--import', 'tsx', 'src/http/server.ts'], { cwd: api, env, stdio: 'inherit' }),
    spawn(process.execPath, ['--import', 'tsx', 'src/worker/main.ts'], { cwd: api, env, stdio: 'inherit' }),
  ];
  const stop = () => {
    for (const child of children) child.kill();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  for (const child of children) {
    child.on('exit', (code) => {
      // One half gone means the tests would hang: stop the other too.
      for (const other of children) if (other !== child) other.kill();
      process.exit(code ?? 1);
    });
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.otf': 'font/otf',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
};

/** Serves the built app; any path that is not a file gets index.html, as the app's routes are in the browser. */
function startApp(): void {
  const web = join(root, 'apps', 'app', 'build', 'web');
  if (!existsSync(join(web, 'index.html'))) {
    throw new Error('apps/app/build/web is missing: build the app first (see e2e/playwright.config.ts)');
  }
  createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    const file = normalize(join(web, path));
    const found = file.startsWith(web) && existsSync(file) && extname(file) !== '' ? file : join(web, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(found)] ?? 'application/octet-stream' });
    res.end(readFileSync(found));
  }).listen(PORTS.app, 'localhost');
}

const which = process.argv[2];
if (which === 'backend') startBackend();
else if (which === 'app') startApp();
else throw new Error('Usage: node services.ts backend|app');
