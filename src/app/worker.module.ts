import { Module } from '@nestjs/common';
import { AIExtractionModule } from '../ai-extraction/ai-extraction.module';
import { LoggingModule } from '../common/logging/logging.module';
import { AppConfigModule } from '../config/config.module';
import { DatabaseModule } from '../database/database.module';
import { VendorSubmissionModule } from '../vendor-submission/vendor-submission.module';

/** Root module of the background worker process (src/main.worker.ts). */
@Module({
  imports: [
    AppConfigModule,
    LoggingModule.forRoot('worker'),
    DatabaseModule,
    AIExtractionModule,
    VendorSubmissionModule,
  ],
})
export class WorkerModule {}
