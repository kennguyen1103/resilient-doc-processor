import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppConfig } from '../config/app-config';
import { QueueModule } from '../queue/queue.module';
import { StorageModule } from '../storage/storage.module';
import { DocumentJobsController } from './document-jobs.controller';
import { DocumentJobsService } from './document-jobs.service';
import { DocumentJob } from './entities/document-job.entity';
import { JobAttempt } from './entities/job-attempt.entity';

/** Upload, job status and manual retry (T07, T08, T18). Owns document_jobs and job_attempts. */
@Module({
  imports: [
    TypeOrmModule.forFeature([DocumentJob, JobAttempt]),
    QueueModule,
    StorageModule,
    MulterModule.registerAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        // No storage engine: multer keeps the file in memory (at most MAX_UPLOAD_BYTES),
        // where it is hashed and then written to disk by StorageService.
        limits: { fileSize: config.upload.maxBytes, files: 1, fields: 0 },
      }),
    }),
  ],
  controllers: [DocumentJobsController],
  providers: [DocumentJobsService],
  exports: [TypeOrmModule],
})
export class DocumentJobsModule {}
