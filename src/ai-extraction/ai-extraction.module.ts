import { Module } from '@nestjs/common';

/**
 * Extraction with Gemini (T10-T14). This module is the only place that imports from
 * ./adapters/ and binds DOCUMENT_EXTRACTION_PORT to an adapter chosen by GEMINI_MODE.
 */
@Module({})
export class AIExtractionModule {}
