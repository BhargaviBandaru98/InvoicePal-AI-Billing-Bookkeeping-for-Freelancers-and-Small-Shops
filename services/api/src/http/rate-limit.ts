import type { Redis } from 'ioredis';

/** Returns 0 when allowed, otherwise the seconds to wait. */
export type RateLimiter = (key: string, limit: number, windowSeconds: number) => Promise<number>;

/**
 * Fixed-window counter in Redis (NFR: rate limits). While Redis is down or does not answer in time the request goes
 * through and the problem is reported: billing must not stop because the counter did (D35).
 */
export function createRedisRateLimiter(redis: Redis, onProblem: (err: unknown) => void, timeoutMs = 1_000): RateLimiter {
  const count = async (redisKey: string, limit: number, windowSeconds: number): Promise<number> => {
    const used = await redis.incr(redisKey);
    if (used === 1) await redis.expire(redisKey, windowSeconds);
    if (used <= limit) return 0;
    const ttl = await redis.ttl(redisKey);
    if (ttl > 0) return ttl;
    // A window left without an end (the server stopped between the two commands) would block for good.
    await redis.expire(redisKey, windowSeconds);
    return windowSeconds;
  };
  return async (key, limit, windowSeconds) => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Redis gave no answer in ${timeoutMs} ms`)), timeoutMs);
    });
    try {
      return await Promise.race([count(`rl:${key}`, limit, windowSeconds), late]);
    } catch (err) {
      onProblem(err);
      return 0;
    } finally {
      clearTimeout(timer);
    }
  };
}
