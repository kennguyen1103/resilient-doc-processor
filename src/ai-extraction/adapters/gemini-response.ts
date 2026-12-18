import { z } from 'zod';
import { formatExtractionIssues, validateExtraction } from '../ai-extraction.schema';
import type {
  ExtractionMeta,
  ExtractionResult,
  ExtractOptions,
} from '../ports/document-extraction.port';
import { ClassifiedAiError } from '../ports/ai-error';
import {
  classifyGeminiHttpError,
  type ClassifyOptions,
  type GeminiHttpFailure,
} from './gemini-error-classifier';

/**
 * Turns a 200 `generateContent` body into an `ExtractionResult` (ADR-0001, "Validating a 200
 * response"), or throws `ClassifiedAiError`:
 *
 * 1. The prompt was not blocked and `finishReason` is `STOP`. `MAX_TOKENS` is a truncated answer
 *    (`AI_INVALID_RESPONSE`, retryable); `SAFETY`, `RECITATION` and the like are `AI_REJECTED`.
 * 2. Only `text` parts are joined: thinking models add `thought` and `thoughtSignature` parts.
 * 3. The text is JSON that passes the extraction schema and business rules.
 *
 * Error details hold enum values and field paths only, never model text or extracted values.
 */

const partSchema = z.looseObject({
  text: z.string().optional(),
  thought: z.boolean().optional(),
});

const responseSchema = z.looseObject({
  candidates: z
    .array(
      z.looseObject({
        finishReason: z.string().optional(),
        content: z.looseObject({ parts: z.array(partSchema).optional() }).optional(),
      }),
    )
    .optional(),
  promptFeedback: z.looseObject({ blockReason: z.string().optional() }).optional(),
  usageMetadata: z
    .looseObject({
      promptTokenCount: z.number().optional(),
      candidatesTokenCount: z.number().optional(),
      thoughtsTokenCount: z.number().optional(),
    })
    .optional(),
  modelVersion: z.string().optional(),
  responseId: z.string().optional(),
});

/** A truncated answer may succeed on retry; every other non-STOP reason is a refusal. */
const RETRYABLE_FINISH_REASONS = new Set(['MAX_TOKENS']);
const ENUM_VALUE = /^[A-Z][A-Z0-9_]{0,63}$/;

/** A `generateContent` HTTP response: what `GeminiAdapter` receives and `MockGeminiAdapter` replays. */
export type GeminiRawResponse = GeminiHttpFailure;

/**
 * The one path from an HTTP response to a result, shared by the real and the mock adapter:
 * non-2xx goes through the error classifier, 2xx through `parseGeminiResponse`.
 */
export function interpretGeminiResponse(
  response: GeminiRawResponse,
  options: ClassifyOptions,
): ExtractionResult {
  if (response.status < 200 || response.status >= 300) {
    throw classifyGeminiHttpError(response, options);
  }
  return parseGeminiResponse(response.body);
}

/** The per-call timeout: the caller's (already capped by the stage deadline), never above GEMINI_CALL_TIMEOUT_MS. */
export function geminiCallTimeoutMs(callTimeoutMs: number, options: ExtractOptions): number {
  return Math.max(1, Math.min(options.timeoutMs, callTimeoutMs));
}

export function parseGeminiResponse(body: unknown): ExtractionResult {
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) throw invalid('envelope_malformed');
  const response = parsed.data;

  const blockReason = response.promptFeedback?.blockReason;
  if (blockReason) throw rejected(`prompt_blocked ${safeEnum(blockReason)}`);

  const candidate = response.candidates?.[0];
  if (!candidate) throw invalid('no_candidates');

  const finishReason = candidate.finishReason;
  if (finishReason !== 'STOP') {
    const reason = `finish_reason ${safeEnum(finishReason)}`;
    if (finishReason === undefined || RETRYABLE_FINISH_REASONS.has(finishReason)) {
      throw invalid(reason);
    }
    throw rejected(reason);
  }

  const text = (candidate.content?.parts ?? [])
    .filter((part) => part.thought !== true && typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
  if (text.trim() === '') throw invalid('empty_text');

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw invalid('json_invalid');
  }

  const validation = validateExtraction(dropOptionalNulls(json));
  if (!validation.ok) throw invalid(formatExtractionIssues(validation.issues));

  return { extraction: validation.extraction, meta: metaOf(response) };
}

/**
 * The prompt asks for null when a field is not present; our schema expresses that by omitting
 * optional fields. Nulls in required fields are kept, so the schema still refuses them.
 */
const OPTIONAL_KEYS = ['taxAmount'] as const;
const OPTIONAL_ITEM_KEYS = ['quantity', 'unitPrice'] as const;

function dropOptionalNulls(json: unknown): unknown {
  if (!isRecord(json)) return json;
  const out = withoutNulls(json, OPTIONAL_KEYS);
  if (Array.isArray(out.items)) {
    out.items = out.items.map((item: unknown) =>
      isRecord(item) ? withoutNulls(item, OPTIONAL_ITEM_KEYS) : item,
    );
  }
  return out;
}

function withoutNulls(
  record: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const out = { ...record };
  for (const key of keys) if (out[key] === null) delete out[key];
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function metaOf(response: z.infer<typeof responseSchema>): ExtractionMeta {
  const usage = response.usageMetadata;
  return {
    modelVersion: response.modelVersion ?? null,
    responseId: response.responseId ?? null,
    promptTokens: usage?.promptTokenCount ?? null,
    outputTokens: usage?.candidatesTokenCount ?? null,
    thoughtsTokens: usage?.thoughtsTokenCount ?? null,
  };
}

function invalid(detail: string): ClassifiedAiError {
  return new ClassifiedAiError('AI_INVALID_RESPONSE', { httpStatus: 200, detail });
}

function rejected(detail: string): ClassifiedAiError {
  return new ClassifiedAiError('AI_REJECTED', { httpStatus: 200, detail });
}

function safeEnum(value: string | undefined): string {
  if (value === undefined) return 'MISSING';
  return ENUM_VALUE.test(value) ? value : 'UNKNOWN';
}
