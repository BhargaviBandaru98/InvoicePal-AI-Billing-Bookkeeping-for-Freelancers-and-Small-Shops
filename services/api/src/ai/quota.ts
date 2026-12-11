import type { Redis } from 'ioredis';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Three errors or time-outs in a row switch a provider off for five minutes (requirements section 7). */
export const ERRORS_BEFORE_OFF = 3;
export const OFF_FOR_MS = 5 * MINUTE;
/** A 429 without a Retry-After header waits this long. */
export const DEFAULT_COOL_DOWN_MS = MINUTE;

/** The day in India, for each business's daily AI captures. */
export const indiaDay = (now: number) => new Date(now + 5.5 * 60 * MINUTE).toISOString().slice(0, 10);
const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);
const untilNextMinute = (now: number) => MINUTE - (now % MINUTE);
/** Providers reset daily limits at different hours; UTC midnight is ours, and a 429 covers the gap. */
const untilNextUtcDay = (now: number) => DAY - (now % DAY);

export type ProviderLimits = { name: string; perMinute: number; perDay: number };

/** A provider's counters, shared by every worker through Redis. */
export interface ProviderQuota {
  /**
   * Milliseconds until the provider may be called (a limit or a 429), 0 when it may be called now, or 'off' after
   * repeated errors: an off provider is skipped, but nothing waits for it.
   */
  waitMs(provider: ProviderLimits, now: number): Promise<number | 'off'>;
  /** Counts one call against the provider's limits. */
  take(name: string, now: number): Promise<void>;
  /** After a 429: skipped until then. */
  coolDown(name: string, ms: number): Promise<void>;
  /** After an error, a time-out or a bad reply; the third in a row switches the provider off for a while. */
  failed(name: string): Promise<void>;
  succeeded(name: string): Promise<void>;
}

/** Each business's AI captures today (D19). */
export interface AiUsage {
  /** Counts the capture once; false when the business has used its limit for today. */
  claim(businessId: string, captureId: string, limit: number, now: number): Promise<boolean>;
  used(businessId: string, now: number): Promise<number>;
}

const key = {
  minute: (name: string, now: number) => `ai:p:${name}:m:${Math.floor(now / MINUTE)}`,
  day: (name: string, now: number) => `ai:p:${name}:d:${utcDay(now)}`,
  coolDown: (name: string) => `ai:p:${name}:cool`,
  off: (name: string) => `ai:p:${name}:off`,
  errors: (name: string) => `ai:p:${name}:err`,
  business: (businessId: string, now: number) => `ai:b:${businessId}:${indiaDay(now)}`,
};

export function createRedisProviderQuota(redis: Redis): ProviderQuota {
  const quota: ProviderQuota = {
    async waitMs(provider, now) {
      const [off, cooling, counts] = await Promise.all([
        redis.exists(key.off(provider.name)),
        redis.pttl(key.coolDown(provider.name)),
        redis.mget(key.minute(provider.name, now), key.day(provider.name, now)),
      ]);
      if (off) return 'off';
      const waits = [cooling > 0 ? cooling : 0];
      if (Number(counts[0] ?? 0) >= provider.perMinute) waits.push(untilNextMinute(now));
      if (Number(counts[1] ?? 0) >= provider.perDay) waits.push(untilNextUtcDay(now));
      return Math.max(...waits);
    },
    async take(name, now) {
      await redis
        .multi()
        .incr(key.minute(name, now))
        .pexpire(key.minute(name, now), 2 * MINUTE)
        .incr(key.day(name, now))
        .pexpire(key.day(name, now), 2 * DAY)
        .exec();
    },
    async coolDown(name, ms) {
      await redis.set(key.coolDown(name), '1', 'PX', Math.max(1, Math.round(ms)));
    },
    async failed(name) {
      const errors = await redis.incr(key.errors(name));
      if (errors === 1) await redis.pexpire(key.errors(name), OFF_FOR_MS);
      if (errors >= ERRORS_BEFORE_OFF) {
        await redis.set(key.off(name), '1', 'PX', OFF_FOR_MS);
        await redis.del(key.errors(name));
      }
    },
    async succeeded(name) {
      await redis.del(key.errors(name));
    },
  };
  return quota;
}

// Atomic, so captures running at the same time cannot pass the limit together; the same capture counts once.
const CLAIM = `
if redis.call('SISMEMBER', KEYS[1], ARGV[1]) == 1 then return 1 end
if redis.call('SCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('SADD', KEYS[1], ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return 1`;

export function createRedisAiUsage(redis: Redis): AiUsage {
  return {
    async claim(businessId, captureId, limit, now) {
      return (await redis.eval(CLAIM, 1, key.business(businessId, now), captureId, limit, 2 * DAY)) === 1;
    },
    used: (businessId, now) => redis.scard(key.business(businessId, now)),
  };
}
