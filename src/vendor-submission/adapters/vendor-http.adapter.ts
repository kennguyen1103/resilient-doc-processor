import { Injectable } from '@nestjs/common';
import type { Extraction } from '../../ai-extraction/ai-extraction.schema';
import { Clock } from '../../common/clock';
import { AppConfig } from '../../config/app-config';
import { ClassifiedVendorError, type VendorErrorCode } from '../ports/vendor-error';
import type {
  PreparedVendorPayload,
  VendorPayload,
  VendorPort,
  VendorSubmitOptions,
  VendorSubmitResult,
} from '../ports/vendor.port';
import { PAYLOAD_VERSION, toVendorPayload } from './vendor-payload.mapper';

const SUBMISSIONS_PATH = '/vendor/v1/submissions';

/** Vendor error codes (`INVALID_PAYLOAD`) are safe to log; message text is not. */
const ENUM_VALUE = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * Vendor HTTP adapter (ADR-0002, ADR-0003): one `fetch` per `submit()`, no retries (the
 * processor schedules them with RetryPolicy), cancelled after `timeoutMs`. Rejects only with
 * `ClassifiedVendorError`. Never logs or returns the payload or the raw vendor body.
 *
 * - 2xx, 409 → success (409: duplicate of an accepted key)
 * - 429 → VENDOR_RATE_LIMITED, 503 → VENDOR_UNAVAILABLE, both with `Retry-After`
 * - other 5xx, 408, timeout, connection error → VENDOR_UNAVAILABLE
 * - other 4xx → VENDOR_REJECTED
 */
@Injectable()
export class VendorHttpAdapter implements VendorPort {
  constructor(
    private readonly config: AppConfig,
    private readonly clock: Clock,
  ) {}

  preparePayload(extraction: Extraction): PreparedVendorPayload {
    return { payload: toVendorPayload(extraction), payloadVersion: PAYLOAD_VERSION };
  }

  async submit(
    idempotencyKey: string,
    payload: VendorPayload,
    { timeoutMs }: VendorSubmitOptions,
  ): Promise<VendorSubmitResult> {
    const signal = AbortSignal.timeout(timeoutMs);
    let status: number;
    let headers: Headers;
    let body: unknown;
    try {
      const response = await fetch(`${this.config.vendor.baseUrl}${SUBMISSIONS_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
        body: JSON.stringify(payload),
        signal,
      });
      status = response.status;
      headers = response.headers;
      // Read the body under the same timeout: a slow body is as bad as a slow status line.
      body = parseJson(await response.text());
    } catch (error) {
      if (signal.aborted) {
        throw new ClassifiedVendorError('VENDOR_UNAVAILABLE', {
          detail: `timeout_after_ms=${timeoutMs}`,
        });
      }
      const errno = networkErrorCode(error);
      throw new ClassifiedVendorError('VENDOR_UNAVAILABLE', {
        detail: errno ? `network ${errno}` : 'network',
      });
    }

    if ((status >= 200 && status < 300) || status === 409) {
      const vendorReference = isRecord(body) ? body.vendorReference : undefined;
      if (typeof vendorReference === 'string' && vendorReference !== '') {
        return { vendorReference, httpStatus: status, duplicate: status === 409 };
      }
      // Accepted but no reference: outcome unknown, so resend; the key makes it safe.
      throw new ClassifiedVendorError('VENDOR_UNAVAILABLE', {
        httpStatus: status,
        detail: `http_${status} missing_reference`,
      });
    }

    const code = codeFor(status);
    const serverDelayMs =
      status === 429 || status === 503
        ? parseRetryAfter(headers.get('retry-after'), this.clock.now())
        : undefined;
    const detail = [`http_${status}`, vendorErrorCode(body)].filter(Boolean).join(' ');
    throw new ClassifiedVendorError(code, { httpStatus: status, serverDelayMs, detail });
  }
}

function codeFor(status: number): VendorErrorCode {
  if (status === 429) return 'VENDOR_RATE_LIMITED';
  if (status === 408 || status >= 500) return 'VENDOR_UNAVAILABLE';
  return 'VENDOR_REJECTED';
}

/** `Retry-After: 120` or `Retry-After: Wed, 17 Dec 2026 10:00:00 GMT`, in milliseconds. */
function parseRetryAfter(value: string | null, now: Date): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, at - now.getTime());
}

/** `{ error: { code: 'IDEMPOTENCY_KEY_REUSED' } }` → the code, if it looks like an enum value. */
function vendorErrorCode(body: unknown): string | undefined {
  const error = isRecord(body) && isRecord(body.error) ? body.error : undefined;
  const code = error?.code;
  return typeof code === 'string' && ENUM_VALUE.test(code) ? code : undefined;
}

function networkErrorCode(cause: unknown): string | undefined {
  // undici: TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })
  const inner = isRecord(cause) && 'cause' in cause ? cause.cause : cause;
  const code = isRecord(inner) ? inner.code : undefined;
  return typeof code === 'string' && ENUM_VALUE.test(code) ? code : undefined;
}

function parseJson(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
