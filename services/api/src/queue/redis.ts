import { Redis } from 'ioredis';

/** A plain client for health checks and rate limits; BullMQ opens its own connections. */
export function createRedis(url: string): Redis {
  return new Redis(url, { maxRetriesPerRequest: 1, lazyConnect: true });
}
