import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

const base = {
  MONGODB_URI: 'mongodb://localhost:27017/x',
  REDIS_URL: 'redis://localhost:6379',
  FIREBASE_PROJECT_ID: 'demo-invoicepal',
};

describe('loadEnv', () => {
  it('applies defaults and treats an empty SENTRY_DSN as unset', () => {
    const env = loadEnv({ ...base, SENTRY_DSN: '' });
    expect(env.PORT).toBe(8080);
    expect(env.NODE_ENV).toBe('development');
    expect(env.SENTRY_DSN).toBeUndefined();
  });

  it('stops start-up when a required value is missing', () => {
    expect(() => loadEnv({ REDIS_URL: base.REDIS_URL })).toThrow(/MONGODB_URI/);
  });
});

describe('Firebase and CORS settings', () => {
  it('refuses the auth emulator in production', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099' })).toThrow(
      /FIREBASE_AUTH_EMULATOR_HOST/,
    );
  });

  it('requires a Firebase project ID', () => {
    expect(() => loadEnv({ MONGODB_URI: base.MONGODB_URI, REDIS_URL: base.REDIS_URL })).toThrow(/FIREBASE_PROJECT_ID/);
  });

  it('splits CORS origins', () => {
    expect(loadEnv({ ...base, CORS_ORIGINS: 'http://localhost:8090, https://app.example' }).CORS_ORIGINS).toEqual([
      'http://localhost:8090',
      'https://app.example',
    ]);
  });
});
