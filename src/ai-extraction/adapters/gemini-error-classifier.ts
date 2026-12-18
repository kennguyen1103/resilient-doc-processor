import { ClassifiedAiError, type AiErrorCode } from '../ports/ai-error';

/**
 * Maps a failed Gemini HTTP call to a `ClassifiedAiError` (ADR-0001). Provider-specific:
 * the `google.rpc` error body (`RetryInfo`, `QuotaFailure`, `ErrorInfo`) is read only here.
 * The resulting error carries the code, the HTTP status, the server delay and a `detail` made
 * of status and enum values only, never upstream message text (it can name internal settings).
 */

export interface GeminiHttpFailure {
  readonly status: number;
  /** Response headers; only `retry-after` is read. */
  readonly headers: Headers;
  /** Parsed JSON body, or the raw text when it was not JSON, or undefined. */
  readonly body: unknown;
}

export interface ClassifyOptions {
  /** Added to `RetryInfo.retryDelay`, which Gemini truncates to whole seconds. */
  readonly retryDelaySafetyMs: number;
  /** Current time, for a `Retry-After` given as an HTTP date. */
  readonly now: Date;
}

const RETRY_INFO = 'type.googleapis.com/google.rpc.RetryInfo';
const QUOTA_FAILURE = 'type.googleapis.com/google.rpc.QuotaFailure';
const ERROR_INFO = 'type.googleapis.com/google.rpc.ErrorInfo';

/** Upstream enum values (`RESOURCE_EXHAUSTED`, `API_KEY_INVALID`) are safe to log; free text is not. */
const ENUM_VALUE = /^[A-Z][A-Z0-9_]{0,63}$/;

export function classifyGeminiHttpError(
  failure: GeminiHttpFailure,
  options: ClassifyOptions,
): ClassifiedAiError {
  const { status } = failure;
  const error = readErrorBody(failure.body);
  const code = codeFor(status, error);
  const detail = [`http_${status}`, safeEnum(error.status), safeEnum(error.reason)]
    .filter(Boolean)
    .join(' ');

  const serverDelayMs =
    code === 'AI_RATE_LIMITED' || code === 'AI_UNAVAILABLE'
      ? serverDelay(failure.headers, error.retryDelay, options)
      : undefined;

  return new ClassifiedAiError(code, { httpStatus: status, serverDelayMs, detail });
}

/** The call failed before an HTTP response (DNS, connection reset, TLS). */
export function geminiNetworkError(cause: unknown): ClassifiedAiError {
  const errno = networkErrorCode(cause);
  return new ClassifiedAiError('AI_UNAVAILABLE', {
    detail: errno ? `network ${errno}` : 'network',
  });
}

/** Our per-call timeout fired (AbortController). */
export function geminiTimeoutError(timeoutMs: number): ClassifiedAiError {
  return new ClassifiedAiError('AI_TIMEOUT', { detail: `timeout_after_ms=${timeoutMs}` });
}

function codeFor(status: number, error: ParsedErrorBody): AiErrorCode {
  if (status === 429) {
    return error.quotaIds.some((id) => id.includes('PerDay'))
      ? 'AI_QUOTA_EXHAUSTED'
      : 'AI_RATE_LIMITED';
  }
  if (status === 408 || status >= 500) return 'AI_UNAVAILABLE';
  if (status === 401 || status === 403 || status === 404) return 'AI_CONFIG_ERROR';
  // Gemini also answers an invalid key with 400 INVALID_ARGUMENT + ErrorInfo.reason API_KEY_INVALID.
  if (status === 400 && error.reason === 'API_KEY_INVALID') return 'AI_CONFIG_ERROR';
  return 'AI_REJECTED';
}

/** `Retry-After` (seconds or HTTP date) wins; otherwise `RetryInfo.retryDelay` + margin. */
function serverDelay(
  headers: Headers,
  retryDelay: string | undefined,
  options: ClassifyOptions,
): number | undefined {
  const header = parseRetryAfter(headers.get('retry-after'), options.now);
  if (header !== undefined) return header;
  const body = parseDuration(retryDelay);
  return body === undefined ? undefined : body + options.retryDelaySafetyMs;
}

/** `Retry-After: 120` or `Retry-After: Wed, 17 Dec 2026 10:00:00 GMT`. */
export function parseRetryAfter(value: string | null, now: Date): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, at - now.getTime());
}

/** A protobuf JSON `Duration` such as `"13s"` or `"13.5s"`, in milliseconds. */
export function parseDuration(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const match = /^(\d+(?:\.\d+)?)s$/.exec(value.trim());
  return match ? Math.ceil(Number(match[1]) * 1000) : undefined;
}

interface ParsedErrorBody {
  readonly status?: string;
  readonly reason?: string;
  readonly retryDelay?: string;
  readonly quotaIds: readonly string[];
}

/** Reads `{ error: { status, details: [...] } }` defensively: proxies may send HTML or nothing. */
function readErrorBody(body: unknown): ParsedErrorBody {
  const error = isRecord(body) && isRecord(body.error) ? body.error : undefined;
  if (!error) return { quotaIds: [] };

  const details = Array.isArray(error.details) ? error.details.filter(isRecord) : [];
  const ofType = (type: string) => details.filter((d) => d['@type'] === type);

  const retryDelay = ofType(RETRY_INFO)
    .map((d) => d.retryDelay)
    .find((v): v is string => typeof v === 'string');
  const quotaIds = ofType(QUOTA_FAILURE).flatMap((d) =>
    (Array.isArray(d.violations) ? d.violations.filter(isRecord) : [])
      .map((v) => v.quotaId)
      .filter((id): id is string => typeof id === 'string'),
  );
  const reason = ofType(ERROR_INFO)
    .map((d) => d.reason)
    .find((v): v is string => typeof v === 'string');

  return {
    status: typeof error.status === 'string' ? error.status : undefined,
    reason,
    retryDelay,
    quotaIds,
  };
}

function safeEnum(value: string | undefined): string | undefined {
  return value !== undefined && ENUM_VALUE.test(value) ? value : undefined;
}

function networkErrorCode(cause: unknown): string | undefined {
  // undici: TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })
  const inner = isRecord(cause) && 'cause' in cause ? cause.cause : cause;
  const code = isRecord(inner) ? inner.code : undefined;
  return typeof code === 'string' && ENUM_VALUE.test(code) ? code : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
