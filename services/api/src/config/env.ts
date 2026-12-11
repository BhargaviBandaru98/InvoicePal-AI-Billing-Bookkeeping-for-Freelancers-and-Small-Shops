import { z } from 'zod';

// Empty strings in .env files mean "not set".
const optional = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v));

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(8080),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    MONGODB_URI: z.string().min(1),
    REDIS_URL: z.string().min(1),
    /** Redis key prefix for the job queues; the end-to-end tests use their own so they never share jobs. */
    QUEUE_PREFIX: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .default('bull'),
    SENTRY_DSN: optional,
    APP_VERSION: z.string().default('dev'),
    /** Firebase project whose ID tokens are accepted. Local development uses demo-invoicepal (emulator). */
    FIREBASE_PROJECT_ID: z.string().min(1),
    /** host:port of the Firebase Auth emulator. Never set in production: it accepts unsigned tokens. */
    FIREBASE_AUTH_EMULATOR_HOST: optional,
    /** Comma-separated web origins allowed to call the API from a browser (the Flutter web app). */
    CORS_ORIGINS: optional.transform((v) =>
      v
        ? v
            .split(',')
            .map((o) => o.trim())
            .filter(Boolean)
        : [],
    ),
    /** Address customers open invoice links on, without a trailing slash (D14). */
    PUBLIC_BASE_URL: optional.pipe(z.url().optional()),
    /** An installed Chrome, Chromium or Edge for making PDFs (worker only). */
    CHROME_PATH: optional,
    /** Only in the Docker image, where Chromium's sandbox cannot start; the page is our own escaped HTML. */
    CHROME_NO_SANDBOX: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Cloudflare R2 for PDFs: all four, or none to use FILES_DIR (development only). */
    R2_ACCOUNT_ID: optional,
    R2_ACCESS_KEY_ID: optional,
    R2_SECRET_ACCESS_KEY: optional,
    R2_BUCKET: optional,
    /** Local folder for PDFs while R2 is not set up (development only). */
    FILES_DIR: z.string().default('.data/files'),
  })
  .refine((env) => !(env.NODE_ENV === 'production' && env.FIREBASE_AUTH_EMULATOR_HOST), {
    message: 'FIREBASE_AUTH_EMULATOR_HOST must not be set in production',
    path: ['FIREBASE_AUTH_EMULATOR_HOST'],
  })
  .refine(
    (env) => {
      const set = [env.R2_ACCOUNT_ID, env.R2_ACCESS_KEY_ID, env.R2_SECRET_ACCESS_KEY, env.R2_BUCKET].filter(Boolean);
      return set.length === 0 || set.length === 4;
    },
    { message: 'Set all four R2_ variables, or none', path: ['R2_BUCKET'] },
  )
  .refine((env) => !(env.NODE_ENV === 'production' && !env.R2_BUCKET), {
    message: 'R2 must be set up in production (a local folder is for development only)',
    path: ['R2_BUCKET'],
  })
  .refine((env) => !(env.NODE_ENV === 'production' && !env.PUBLIC_BASE_URL), {
    message: 'PUBLIC_BASE_URL must be set in production',
    path: ['PUBLIC_BASE_URL'],
  });

export type Env = z.infer<typeof EnvSchema>;

/** Reads and validates configuration once at start-up; the process stops if anything is missing. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/** R2 settings when all four are set, otherwise null (development uses FILES_DIR). */
export function r2Config(
  env: Env,
): { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string } | null {
  return env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET
    ? {
        accountId: env.R2_ACCOUNT_ID,
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
        bucket: env.R2_BUCKET,
      }
    : null;
}

/** The address invoice links start with: PUBLIC_BASE_URL, or the API itself in development. */
export const publicBaseUrl = (env: Env): string =>
  (env.PUBLIC_BASE_URL ?? `http://localhost:${env.PORT}`).replace(/\/+$/, '');
