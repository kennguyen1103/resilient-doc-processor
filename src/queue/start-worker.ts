import type { Worker } from 'bullmq';

export interface WorkerSettings {
  readonly concurrency: number;
  /** Queue-wide: BullMQ keeps the limiter state in Redis, shared by every worker. */
  readonly limiter?: { readonly max: number; readonly duration: number };
}

/**
 * Applies env-driven settings to a worker created with `autorun: false`, then starts it.
 * `@Processor()` options are static, so they cannot come from the validated config.
 * BullMQ reads `opts.limiter` each time it fetches a job, so setting it before `run()` is enough.
 */
export function startWorker(
  worker: Worker,
  settings: WorkerSettings,
  onError: (error: unknown) => void,
): void {
  worker.concurrency = settings.concurrency;
  if (settings.limiter) {
    (worker.opts as { limiter?: WorkerSettings['limiter'] }).limiter = { ...settings.limiter };
  }
  worker.run().catch(onError);
}
