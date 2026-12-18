import { Module } from '@nestjs/common';
import { AIExtractionModule } from '../ai-extraction/ai-extraction.module';
import { VendorSubmissionModule } from '../vendor-submission/vendor-submission.module';

/** Root module of the background worker process (src/main.worker.ts). */
@Module({
  imports: [AIExtractionModule, VendorSubmissionModule],
})
export class WorkerModule {}
