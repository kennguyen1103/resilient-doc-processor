import type { Extraction } from '../ai-extraction.schema';

/** DI token bound by AIExtractionModule to the adapter chosen by GEMINI_MODE. */
export const DOCUMENT_EXTRACTION_PORT = Symbol('DOCUMENT_EXTRACTION_PORT');

export interface ExtractionInput {
  /** The uploaded file. Sensitive: never log it. */
  readonly content: Buffer;
  readonly mimeType: string;
}

export interface ExtractOptions {
  /** Cancel the call after this many milliseconds (already capped by the stage deadline). */
  readonly timeoutMs: number;
  readonly context: {
    readonly jobId: string;
    /** 1-based attempt number stored in MySQL; the mock uses it for "fail N times". */
    readonly attemptNo: number;
  };
}

/** Traceability data stored with the attempt (ADR-0001). */
export interface ExtractionMeta {
  readonly modelVersion: string | null;
  readonly responseId: string | null;
  readonly promptTokens: number | null;
  readonly outputTokens: number | null;
  readonly thoughtsTokens: number | null;
}

export interface ExtractionResult {
  /** Validated against the schema and business rules. Sensitive: never log it. */
  readonly extraction: Extraction;
  readonly meta: ExtractionMeta;
}

/**
 * Extracts structured data from a document. Rejects only with ClassifiedAiError.
 * Inputs and outputs are our own types, never SDK or HTTP types.
 */
export interface DocumentExtractionPort {
  extract(input: ExtractionInput, options: ExtractOptions): Promise<ExtractionResult>;
}
