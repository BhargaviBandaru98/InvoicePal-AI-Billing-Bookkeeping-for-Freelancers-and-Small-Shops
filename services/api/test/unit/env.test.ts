import { describe, expect, it } from 'vitest';
import { loadEnv, publicBaseUrl, s3Config } from '../../src/config/env.js';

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

  it('keeps the job queues under "bull" unless another prefix is given', () => {
    expect(loadEnv(base).QUEUE_PREFIX).toBe('bull');
    expect(loadEnv({ ...base, QUEUE_PREFIX: 'e2e' }).QUEUE_PREFIX).toBe('e2e');
    expect(() => loadEnv({ ...base, QUEUE_PREFIX: 'e2e:x' })).toThrow(/QUEUE_PREFIX/);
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

describe('File storage settings (D14)', () => {
  const s3 = {
    S3_ENDPOINT: 'https://s3.eu-central-003.backblazeb2.com/',
    S3_REGION: 'eu-central-003',
    S3_ACCESS_KEY_ID: 'id',
    S3_SECRET_ACCESS_KEY: 'secret',
    S3_BUCKET: 'bills',
  };
  const prod = { ...base, NODE_ENV: 'production', PUBLIC_BASE_URL: 'https://api.example.in' };

  it('uses a local folder and the API address in development', () => {
    const env = loadEnv(base);
    expect(s3Config(env)).toBeNull();
    expect(env.FILES_DIR).toBe('.data/files');
    expect(publicBaseUrl(env)).toBe('http://localhost:8080');
  });

  it('takes all five S3 settings or none', () => {
    expect(s3Config(loadEnv({ ...base, ...s3 }))).toEqual({
      endpoint: 'https://s3.eu-central-003.backblazeb2.com',
      region: 'eu-central-003',
      accessKeyId: 'id',
      secretAccessKey: 'secret',
      bucket: 'bills',
    });
    expect(() => loadEnv({ ...base, S3_BUCKET: 'bills' })).toThrow(/S3_/);
  });

  it('refuses an endpoint that is not https or has a path, and a region with other characters', () => {
    expect(() => loadEnv({ ...base, ...s3, S3_ENDPOINT: 'http://s3.example.com' })).toThrow(/https/);
    expect(() => loadEnv({ ...base, ...s3, S3_ENDPOINT: 'https://s3.example.com/bills' })).toThrow(/https/);
    expect(() => loadEnv({ ...base, ...s3, S3_REGION: 'EU Central' })).toThrow(/letters, digits/);
  });

  it('refuses production without S3 storage or a public address', () => {
    expect(() => loadEnv(prod)).toThrow(/S3 storage must be set up/);
    expect(() => loadEnv({ ...base, ...s3, NODE_ENV: 'production' })).toThrow(/PUBLIC_BASE_URL/);
    expect(publicBaseUrl(loadEnv({ ...prod, ...s3, PUBLIC_BASE_URL: 'https://api.example.in/' }))).toBe(
      'https://api.example.in',
    );
  });
});
