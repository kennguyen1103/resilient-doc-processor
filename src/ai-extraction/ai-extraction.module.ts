import { Module } from '@nestjs/common';
import { Clock } from '../common/clock';
import { LOGGER, type AppLogger } from '../common/logging/logger';
import { AppConfig } from '../config/app-config';
import { GeminiAdapter } from './adapters/gemini.adapter';
import { MockGeminiAdapter } from './adapters/mock-gemini.adapter';
import {
  DOCUMENT_EXTRACTION_PORT,
  type DocumentExtractionPort,
} from './ports/document-extraction.port';

/**
 * Extraction with Gemini (T10-T14). This module is the only place that imports from
 * ./adapters/ and binds DOCUMENT_EXTRACTION_PORT to an adapter chosen by GEMINI_MODE:
 * GeminiAdapter (real; checks the key and model at startup) or MockGeminiAdapter (mock;
 * MOCK_GEMINI_SCENARIO). Imported by the worker only, so the API process never calls Gemini.
 */
@Module({
  providers: [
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
