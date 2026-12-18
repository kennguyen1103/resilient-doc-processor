import { Module } from '@nestjs/common';
import { DocumentJobsModule } from '../document-jobs/document-jobs.module';

/** Root module of the HTTP API process (src/main.api.ts). */
@Module({
  imports: [DocumentJobsModule],
})
export class ApiModule {}
