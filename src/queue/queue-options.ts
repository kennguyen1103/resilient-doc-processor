import type { QueueOptions } from 'bullmq';
import type { AppConfig } from '../config/app-config';

/**
 * Shared BullMQ options for every queue.
 *
 * `attempts: 1` turns BullMQ's own retry off: the processors schedule retries themselves with
 * `job.moveToDelayed()` + `DelayedError`, using src/retry/retry-policy.ts, and count attempts
 * in MySQL (ADR-0001). Finished jobs are kept for inspection, then removed by age.
 */
export function buildQueueOptions(config: AppConfig): QueueOptions {
  const age = config.queue.jobRetentionSeconds;
  return {
    connection: { host: config.redis.host, port: config.redis.port },
    defaultJobOptions: {
      attempts: 1,
      removeOnComplete: { age },
      removeOnFail: { age },
    },
  };
}
