/** Classification of a failed extraction call (ADR-0001). */
export const AI_ERROR_CODES = [
  'AI_RATE_LIMITED',
  'AI_QUOTA_EXHAUSTED',
  'AI_UNAVAILABLE',
  'AI_TIMEOUT',
  'AI_INVALID_RESPONSE',
  'AI_CONFIG_ERROR',
  'AI_REJECTED',
  'AI_DEADLINE_EXCEEDED',
] as const;
export type AiErrorCode = (typeof AI_ERROR_CODES)[number];

/** Whether a code may be retried automatically. Per-code attempt limits live in RetryPolicy. */
export const AI_ERROR_RETRYABLE: Readonly<Record<AiErrorCode, boolean>> = {
  AI_RATE_LIMITED: true,
  AI_QUOTA_EXHAUSTED: false,
  AI_UNAVAILABLE: true,
  AI_TIMEOUT: true,
  AI_INVALID_RESPONSE: true,
  AI_CONFIG_ERROR: false,
  AI_REJECTED: false,
  AI_DEADLINE_EXCEEDED: false,
};

export interface ClassifiedAiErrorOptions {
  /** HTTP status of the upstream response, when there was one. */
  readonly httpStatus?: number;
  /** Delay the provider asked for (Retry-After or RetryInfo, safety margin included). */
  readonly serverDelayMs?: number;
  /** Safe detail for logs: field paths and reason codes only, never values or upstream text. */
  readonly detail?: string;
  readonly cause?: unknown;
}

/**
 * The only error an extraction adapter throws. Its message is the code, never upstream text,
 * so it is safe to log; clients see the safe message for the code.
 */
export class ClassifiedAiError extends Error {
  readonly code: AiErrorCode;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly serverDelayMs?: number;
  readonly detail?: string;

  constructor(code: AiErrorCode, options: ClassifiedAiErrorOptions = {}) {
    super(code, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ClassifiedAiError';
    this.code = code;
    this.retryable = AI_ERROR_RETRYABLE[code];
    this.httpStatus = options.httpStatus;
    this.serverDelayMs = options.serverDelayMs;
    this.detail = options.detail;
  }
}
