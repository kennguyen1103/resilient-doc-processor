import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Clock } from '../common/clock';
import { LOGGER, type AppLogger } from '../common/logging/logger';
import { AppConfig } from '../config/app-config';
import { DocumentJob } from '../document-jobs/entities/document-job.entity';
import { JobAttempt } from '../document-jobs/entities/job-attempt.entity';
import { QueueModule } from '../queue/queue.module';
import { AI_MAX_ATTEMPTS, RetryPolicy } from '../retry/retry-policy';
import { StorageModule } from '../storage/storage.module';
import { GeminiAdapter } from './adapters/gemini.adapter';
import { MockGeminiAdapter } from './adapters/mock-gemini.adapter';
import { AiExtractionProcessor } from './ai-extraction.processor';
import { AiExtractionService } from './ai-extraction.service';
import {
  DOCUMENT_EXTRACTION_PORT,
  type DocumentExtractionPort,
} from './ports/document-extraction.port';

/**
 * Extraction with Gemini (T10-T14). This module is the only place that imports from
 * ./adapters/ and binds DOCUMENT_EXTRACTION_PORT to an adapter chosen by GEMINI_MODE:
 * GeminiAdapter (real; checks the key and model at startup) or MockGeminiAdapter (mock;
 * MOCK_GEMINI_SCENARIO). Imported by the worker only, so the API process never calls Gemini.
 * Also runs the `extraction` queue consumer (T14).
 */
@Module({
  imports: [TypeOrmModule.forFeature([DocumentJob, JobAttempt]), QueueModule, StorageModule],
  providers: [
    AiExtractionService,
    AiExtractionProcessor,
    {
      provide: RetryPolicy,
      inject: [AppConfig, Clock],
      useFactory: (config: AppConfig, clock: Clock): RetryPolicy =>
        new RetryPolicy({ ...config.retry, maxAttempts: AI_MAX_ATTEMPTS }, clock),
    },
    {
      provide: DOCUMENT_EXTRACTION_PORT,
      inject: [AppConfig, Clock, LOGGER],
      useFactory: (config: AppConfig, clock: Clock, logger: AppLogger): DocumentExtractionPort => {
        if (config.gemini.mode === 'real') return new GeminiAdapter(config, clock, logger);
        // The env schema already refuses this; checked again so no other config path can
        // put the simulation into production (ADR-0003).
        if (config.nodeEnv === 'production') {
          throw new Error('GEMINI_MODE=mock is not allowed when NODE_ENV=production');
        }
        return new MockGeminiAdapter(config, clock, logger);
      },
    },
  ],
  exports: [DOCUMENT_EXTRACTION_PORT],
})
export class AIExtractionModule {}
