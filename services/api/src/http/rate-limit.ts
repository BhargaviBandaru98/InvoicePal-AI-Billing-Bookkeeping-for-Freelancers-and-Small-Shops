import type { Redis } from 'ioredis';

/** Returns 0 when allowed, otherwise the seconds to wait. */
export type RateLimiter = (key: string, limit: number, windowSeconds: number) => Promise<number>;

/** Fixed-window counter in Redis (NFR: rate limits on sign-in). */
export function createRedisRateLimiter(redis: Redis): RateLimiter {
  return async (key, limit, windowSeconds) => {
    const redisKey = `rl:${key}`;
    const count = await redis.incr(redisKey);
    if (count === 1) await redis.expire(redisKey, windowSeconds);
    if (count <= limit) return 0;
    const ttl = await redis.ttl(redisKey);
    return ttl > 0 ? ttl : windowSeconds;
  };
}
