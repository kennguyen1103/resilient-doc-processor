import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ClockModule } from '../common/clock';
import { AllExceptionsFilter } from '../common/errors/all-exceptions.filter';
import { LoggingModule } from '../common/logging/logging.module';
import { AppConfigModule } from '../config/config.module';
import { DatabaseModule } from '../database/database.module';
import { DocumentJobsModule } from '../document-jobs/document-jobs.module';
import { HealthModule } from '../health/health.module';
import { QueueModule } from '../queue/queue.module';

/** Root module of the HTTP API process (src/main.api.ts). */
@Module({
  imports: [
    AppConfigModule,
    ClockModule,
    LoggingModule.forRoot('api'),
    DatabaseModule,
    QueueModule,
    DocumentJobsModule,
    HealthModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class ApiModule {}
