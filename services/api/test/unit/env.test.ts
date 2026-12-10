import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

const base = { MONGODB_URI: 'mongodb://localhost:27017/x', REDIS_URL: 'redis://localhost:6379' };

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
