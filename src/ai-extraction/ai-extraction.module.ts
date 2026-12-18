import { Module } from '@nestjs/common';
import { Clock } from '../common/clock';
import { LOGGER, type AppLogger } from '../common/logging/logger';
import { AppConfig } from '../config/app-config';
import { GeminiAdapter } from './adapters/gemini.adapter';
import {
  DOCUMENT_EXTRACTION_PORT,
  type DocumentExtractionPort,
} from './ports/document-extraction.port';

/**
 * Extraction with Gemini (T10-T14). This module is the only place that imports from
 * ./adapters/ and binds DOCUMENT_EXTRACTION_PORT to an adapter chosen by GEMINI_MODE.
 * Imported by the worker only, so the API process never calls Gemini.
 */
@Module({
  providers: [
    {
      provide: DOCUMENT_EXTRACTION_PORT,
      inject: [AppConfig, Clock, LOGGER],
      // Real mode: GeminiAdapter, which also checks the key and model at startup.
      // Mock mode: MockGeminiAdapter is bound here in T13; until then nothing is bound.
      useFactory: (
        config: AppConfig,
        clock: Clock,
        logger: AppLogger,
      ): DocumentExtractionPort | null =>
        config.gemini.mode === 'real' ? new GeminiAdapter(config, clock, logger) : null,
    },
  ],
  exports: [DOCUMENT_EXTRACTION_PORT],
})
export class AIExtractionModule {}
