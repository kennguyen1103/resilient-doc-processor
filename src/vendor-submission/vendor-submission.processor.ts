import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, type OnApplicationBootstrap } from '@nestjs/common';
import { DelayedError, type Job } from 'bullmq';
import { runInJobContext, type CorrelatedJobData } from '../common/correlation/job-correlation';
import { LOGGER, type AppLogger } from '../common/logging/logger';
import { AppConfig } from '../config/app-config';
import { SUBMISSION_QUEUE, type SubmissionJobData } from '../queue/queue-names';
import { startWorker } from '../queue/start-worker';
import { VendorSubmissionService } from './vendor-submission.service';

/**
 * Consumer of the `submission` queue (ADR-0002). Thin: the service does the work; this class
 * turns a "retry" answer into a BullMQ delayed re-run. No BullMQ auto-retry is used.
 */
@Processor(SUBMISSION_QUEUE, { autorun: false })
export class VendorSubmissionProcessor extends WorkerHost implements OnApplicationBootstrap {
  constructor(
    private readonly service: VendorSubmissionService,
    private readonly config: AppConfig,
    @Inject(LOGGER) private readonly logger: AppLogger,
  ) {
    super();
  }

  onApplicationBootstrap(): void {
    startWorker(this.worker, { concurrency: this.config.queue.submissionConcurrency }, (error) =>
      this.logger.error(
        { queue: SUBMISSION_QUEUE, cause: error instanceof Error ? error.name : 'UNKNOWN' },
        'worker stopped',
      ),
    );
  }

  async process(
    job: Job<SubmissionJobData & Partial<CorrelatedJobData>>,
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
