import { z } from 'zod';

// Empty strings in .env files mean "not set".
const optional = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v));

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  MONGODB_URI: z.string().min(1),
  REDIS_URL: z.string().min(1),
  SENTRY_DSN: optional,
  APP_VERSION: z.string().default('dev'),
  /** Firebase project whose ID tokens are accepted. Local development uses demo-invoicepal (emulator). */
  FIREBASE_PROJECT_ID: z.string().min(1),
  /** host:port of the Firebase Auth emulator. Never set in production: it accepts unsigned tokens. */
  FIREBASE_AUTH_EMULATOR_HOST: optional,
  /** Comma-separated web origins allowed to call the API from a browser (the Flutter web app). */
  CORS_ORIGINS: optional.transform((v) => (v ? v.split(',').map((o) => o.trim()).filter(Boolean) : [])),
}).refine((env) => !(env.NODE_ENV === 'production' && env.FIREBASE_AUTH_EMULATOR_HOST), {
  message: 'FIREBASE_AUTH_EMULATOR_HOST must not be set in production',
  path: ['FIREBASE_AUTH_EMULATOR_HOST'],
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
