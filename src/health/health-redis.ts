import { Redis } from 'ioredis';
import type { AppConfig } from '../config/app-config';

/** DI token for the Redis client used only by the health check. */
export const HEALTH_REDIS = Symbol('HEALTH_REDIS');

/** The part of the Redis client the health check uses; tests replace it with a stub. */
export interface HealthRedisClient {
  ping(): Promise<string>;
  disconnect(): void;
}

/**
 * A dedicated connection, so a check never waits behind queue traffic. With the offline queue
 * off, PING fails at once while Redis is unreachable instead of waiting for a reconnect;
 * ioredis keeps reconnecting in the background, so the check recovers when Redis is back.
 */
export function createHealthRedisClient(config: AppConfig): HealthRedisClient {
  const client = new Redis({
    host: config.redis.host,
    port: config.redis.port,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: config.health.timeoutMs,
  });
  // Connection errors surface through failed checks; without a listener ioredis prints them.
  client.on('error', () => undefined);
  return client;
}
