import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, type OnApplicationBootstrap } from '@nestjs/common';
import { DelayedError, type Job } from 'bullmq';
import { runInJobContext, type CorrelatedJobData } from '../common/correlation/job-correlation';
import { LOGGER, type AppLogger } from '../common/logging/logger';
import { AppConfig } from '../config/app-config';
import type { ExtractionJobData } from '../document-jobs/document-jobs.service';
import { EXTRACTION_QUEUE } from '../queue/queue-names';
import { startWorker } from '../queue/start-worker';
import { AiExtractionService } from './ai-extraction.service';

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
