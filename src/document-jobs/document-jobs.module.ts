import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DocumentJob } from './entities/document-job.entity';
import { JobAttempt } from './entities/job-attempt.entity';

/** Upload, job status and manual retry (T07, T08, T18). Owns document_jobs and job_attempts. */
@Module({
  imports: [TypeOrmModule.forFeature([DocumentJob, JobAttempt])],
  exports: [TypeOrmModule],
})
export class DocumentJobsModule {}
