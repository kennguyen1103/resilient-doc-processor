/** Classification of a failed vendor submission (ADR-0002). */
export const VENDOR_ERROR_CODES = [
  'VENDOR_UNAVAILABLE',
  'VENDOR_RATE_LIMITED',
  'VENDOR_REJECTED',
] as const;
export type VendorErrorCode = (typeof VENDOR_ERROR_CODES)[number];

/** Whether a code may be retried automatically. Attempt limits live in RetryPolicy. */
export const VENDOR_ERROR_RETRYABLE: Readonly<Record<VendorErrorCode, boolean>> = {
  VENDOR_UNAVAILABLE: true,
  VENDOR_RATE_LIMITED: true,
  VENDOR_REJECTED: false,
};

export interface ClassifiedVendorErrorOptions {
  /** HTTP status of the vendor response, when there was one. */
  readonly httpStatus?: number;
  /** Delay the vendor asked for with `Retry-After`. */
  readonly serverDelayMs?: number;
  /** Safe detail for logs: status and enum codes only, never vendor message text or payload. */
  readonly detail?: string;
  readonly cause?: unknown;
}

/**
 * The only error a vendor adapter throws. Its message is the code, never vendor text, so it is
 * safe to log; clients see the safe message for the code.
 */
export class ClassifiedVendorError extends Error {
  readonly code: VendorErrorCode;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly serverDelayMs?: number;
  readonly detail?: string;

  constructor(code: VendorErrorCode, options: ClassifiedVendorErrorOptions = {}) {
    super(code, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ClassifiedVendorError';
    this.code = code;
    this.retryable = VENDOR_ERROR_RETRYABLE[code];
    this.httpStatus = options.httpStatus;
    this.serverDelayMs = options.serverDelayMs;
    this.detail = options.detail;
  }
}
