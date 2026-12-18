import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, type OnApplicationBootstrap } from '@nestjs/common';
import { DelayedError, type Job, type Worker } from 'bullmq';
import { runInJobContext, type CorrelatedJobData } from '../common/correlation/job-correlation';
import { LOGGER, type AppLogger } from '../common/logging/logger';
import { AppConfig } from '../config/app-config';
import type { ExtractionJobData } from '../document-jobs/document-jobs.service';
import { EXTRACTION_QUEUE } from '../queue/queue-names';
import { AiExtractionService } from './ai-extraction.service';

export interface ExtractionWorkerSettings {
  readonly concurrency: number;
  /** Queue-wide: BullMQ keeps the limiter state in Redis, shared by every worker. */
  readonly limiter: { readonly max: number; readonly duration: number };
}

/**
 * Applies env-driven settings to a worker created with `autorun: false`, then starts it.
 * `@Processor()` options are static, so they cannot come from the validated config.
 * BullMQ reads `opts.limiter` each time it fetches a job, so setting it before `run()` is enough.
 */
export function startWorker(
  worker: Worker,
  settings: ExtractionWorkerSettings,
  onError: (error: unknown) => void,
): void {
  worker.concurrency = settings.concurrency;
  (worker.opts as { limiter?: ExtractionWorkerSettings['limiter'] }).limiter = {
    ...settings.limiter,
  };
  worker.run().catch(onError);
}

/**
 * Consumer of the `extraction` queue (ADR-0001). Thin: the service does the work; this class
 * turns a "retry" answer into a BullMQ delayed re-run. No BullMQ auto-retry is used.
 */
@Processor(EXTRACTION_QUEUE, { autorun: false })
export class AiExtractionProcessor extends WorkerHost implements OnApplicationBootstrap {
  constructor(
    private readonly service: AiExtractionService,
    private readonly config: AppConfig,
    @Inject(LOGGER) private readonly logger: AppLogger,
  ) {
    super();
  }

  onApplicationBootstrap(): void {
    startWorker(
      this.worker,
      {
        concurrency: this.config.queue.extractionConcurrency,
        limiter: {
          max: this.config.gemini.rateLimitMax,
          duration: this.config.gemini.rateLimitWindowMs,
        },
      },
      (error) =>
        this.logger.error(
          { queue: EXTRACTION_QUEUE, cause: error instanceof Error ? error.name : 'UNKNOWN' },
          'worker stopped',
        ),
    );
  }

  async process(
    job: Job<ExtractionJobData & Partial<CorrelatedJobData>>,
    token?: string,
  ): Promise<void> {
    await runInJobContext(job.data, async () => {
      const result = await this.service.process(job.data.jobId);
      if (result.action === 'retry') {
        await job.moveToDelayed(result.retryAt.getTime(), token);
        // Tells BullMQ the job was re-scheduled, not completed or failed.
        throw new DelayedError();
      }
    });
  }
}
