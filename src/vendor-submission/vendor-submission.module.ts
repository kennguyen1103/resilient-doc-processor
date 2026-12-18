import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Clock } from '../common/clock';
import { AppConfig } from '../config/app-config';
import { DocumentJob } from '../document-jobs/entities/document-job.entity';
import { JobAttempt } from '../document-jobs/entities/job-attempt.entity';
import { QueueModule } from '../queue/queue.module';
import { RetryPolicy, vendorMaxAttempts } from '../retry/retry-policy';
import { VendorHttpAdapter } from './adapters/vendor-http.adapter';
import { VendorSubmission } from './entities/vendor-submission.entity';
import { VENDOR_PORT } from './ports/vendor.port';
import { VendorSubmissionProcessor } from './vendor-submission.processor';
import { VendorSubmissionService } from './vendor-submission.service';

/**
 * Submission to the vendor API (T16, T17). This module is the only place that imports from
 * ./adapters/ and binds VENDOR_PORT to VendorHttpAdapter, which calls VENDOR_BASE_URL (the real
 * vendor, or mock-vendor locally and in tests). Owns vendor_submissions and runs the
 * `submission` queue consumer. Its RetryPolicy is module-local: same rules as extraction, with
 * VENDOR_MAX_ATTEMPTS, a longer delay cap and no stage deadline (ADR-0002).
 */
@Module({
  imports: [TypeOrmModule.forFeature([DocumentJob, JobAttempt, VendorSubmission]), QueueModule],
  providers: [
    VendorSubmissionService,
    VendorSubmissionProcessor,
    {
      provide: RetryPolicy,
      inject: [AppConfig, Clock],
      useFactory: (config: AppConfig, clock: Clock): RetryPolicy =>
        new RetryPolicy(
          {
            ...config.retry,
            maxDelayMs: config.vendor.retryMaxDelayMs,
            maxAttempts: vendorMaxAttempts(config.vendor.maxAttempts),
          },
          clock,
        ),
    },
    { provide: VENDOR_PORT, useClass: VendorHttpAdapter },
  ],
  exports: [TypeOrmModule, VENDOR_PORT],
})
export class VendorSubmissionModule {}
