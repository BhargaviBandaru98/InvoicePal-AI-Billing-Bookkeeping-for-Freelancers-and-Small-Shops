import { z } from 'zod';

import type { S3Config } from '../files/store.js';

// Empty strings in .env files mean "not set".
const optional = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v));

const commaList = optional.transform((v) =>
  v
    ? v
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean)
    : [],
);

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
    /** The project's service account key file, for the worker to send notifications (D26); none sends none. */
    FIREBASE_SERVICE_ACCOUNT_FILE: optional,
    /** Comma-separated web origins allowed to call the API from a browser (the Flutter web app). */
    CORS_ORIGINS: commaList,
    /** Comma-separated Google accounts of InvoicePal's own staff, who can open the Agent runs page (D23). */
    STAFF_EMAILS: commaList.transform((list) => list.map((e) => e.toLowerCase())).pipe(z.array(z.email())),
    /** Address customers open invoice links on, without a trailing slash (D14). */
    PUBLIC_BASE_URL: optional.pipe(z.url().optional()),
    /** An installed Chrome, Chromium or Edge for making PDFs (worker only). */
    CHROME_PATH: optional,
    /** Only in the Docker image, where Chromium's sandbox cannot start; the page is our own escaped HTML. */
    CHROME_NO_SANDBOX: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /**
     * S3-compatible storage for files (D14; Backblaze B2 now): all five, or none to use FILES_DIR (development
     * only). Endpoint and region come from the provider, e.g. https://s3.eu-central-003.backblazeb2.com.
     */
    S3_ENDPOINT: optional.refine((v) => v === undefined || /^https:\/\/[a-z0-9.-]+\/?$/.test(v), {
      message: 'an https:// address with no path',
    }),
    S3_REGION: optional.refine((v) => v === undefined || /^[a-z0-9-]+$/.test(v), {
      message: 'letters, digits and -',
    }),
    S3_ACCESS_KEY_ID: optional,
    S3_SECRET_ACCESS_KEY: optional,
    S3_BUCKET: optional,
    /** Local folder for files while S3 storage is not set up (development only). */
    FILES_DIR: z.string().default('.data/files'),
    /**
     * AI providers (D3, D19): a key turns a provider on. Models and limits are in src/ai/providers.ts; a model can be
     * changed here without a release when a provider renames or drops one.
     */
    GROQ_API_KEY: optional,
    GROQ_MODEL: optional,
    OPENROUTER_API_KEY: optional,
    OPENROUTER_MODEL: optional,
    GEMINI_API_KEY: optional,
    GEMINI_MODEL: optional,
    /** Speech-to-text model on Groq (D4); default whisper-large-v3-turbo. */
    GROQ_SPEECH_MODEL: optional,
    /** Models that read photos (D20), on providers that do not use our data; none by default. */
    GROQ_VISION_MODEL: optional,
    OPENROUTER_VISION_MODEL: optional,
    /** The AI capture switch (D19): false sends no capture to a model; our own parser and manual billing still work. */
    AI_CAPTURE_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    /** Captures one business may send to the AI each day (India time), so one shop cannot use everyone's quota. */
    AI_DAILY_CAPTURE_LIMIT: z.coerce.number().int().min(0).max(1000).default(20),
  })
  .refine((env) => !(env.NODE_ENV === 'production' && env.FIREBASE_AUTH_EMULATOR_HOST), {
    message: 'FIREBASE_AUTH_EMULATOR_HOST must not be set in production',
    path: ['FIREBASE_AUTH_EMULATOR_HOST'],
  })
  .refine(
    (env) => {
      const set = [env.S3_ENDPOINT, env.S3_REGION, env.S3_ACCESS_KEY_ID, env.S3_SECRET_ACCESS_KEY, env.S3_BUCKET];
      const count = set.filter(Boolean).length;
      return count === 0 || count === set.length;
    },
    { message: 'Set all five S3_ variables, or none', path: ['S3_BUCKET'] },
  )
  .refine((env) => !(env.NODE_ENV === 'production' && !env.S3_BUCKET), {
    message: 'S3 storage must be set up in production (a local folder is for development only)',
    path: ['S3_BUCKET'],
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

/** S3 storage settings when all five are set, otherwise null (development uses FILES_DIR). */
export function s3Config(env: Env): S3Config | null {
  return env.S3_ENDPOINT && env.S3_REGION && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY && env.S3_BUCKET
    ? {
        endpoint: env.S3_ENDPOINT.replace(/\/+$/, ''),
        region: env.S3_REGION,
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
        bucket: env.S3_BUCKET,
      }
    : null;
}

/** The address invoice links start with: PUBLIC_BASE_URL, or the API itself in development. */
export const publicBaseUrl = (env: Env): string =>
  (env.PUBLIC_BASE_URL ?? `http://localhost:${env.PORT}`).replace(/\/+$/, '');
