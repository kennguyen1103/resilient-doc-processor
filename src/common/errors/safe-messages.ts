/**
 * The only messages clients ever see. Upstream text, stack traces and framework messages are
 * replaced by the entry for the error code. Later tasks add their codes here.
 */
export const SAFE_MESSAGES = {
  INTERNAL_ERROR: 'An unexpected error occurred.',
  BAD_REQUEST: 'The request is invalid.',
  VALIDATION_FAILED: 'The request failed validation.',
  UNAUTHORIZED: 'Authentication is required.',
  FORBIDDEN: 'You are not allowed to perform this action.',
  NOT_FOUND: 'The requested resource was not found.',
  METHOD_NOT_ALLOWED: 'The method is not allowed for this resource.',
  CONFLICT: 'The request conflicts with the current state of the resource.',
  PAYLOAD_TOO_LARGE: 'The request body is too large.',
  UNSUPPORTED_MEDIA_TYPE: 'The media type is not supported.',
  TOO_MANY_REQUESTS: 'Too many requests. Try again later.',
  SERVICE_UNAVAILABLE: 'The service is temporarily unavailable.',
  // Upload (T07)
  FILE_REQUIRED: 'A file is required in the multipart field "file".',
  FILE_TOO_LARGE: 'The file exceeds the maximum upload size.',
  INVALID_IDEMPOTENCY_KEY:
    'The Idempotency-Key header must be 1-128 characters of letters, digits, ".", "_", ":" or "-".',
  QUEUE_UNAVAILABLE: 'The job could not be queued for processing. Retry the job later.',
  // Job status (T08)
  INVALID_JOB_ID: 'The job ID must be a UUID.',
  JOB_NOT_FOUND: 'No job exists with this ID.',
  // Manual retry (T18)
  JOB_NOT_RETRYABLE: 'The job cannot be retried in its current state.',
  // Extraction (T14, ADR-0001). Generic on purpose: upstream text names internal settings.
  AI_RATE_LIMITED: 'The extraction service is rate limited. Retry the job later.',
  AI_QUOTA_EXHAUSTED: 'The extraction service quota is exhausted. Retry the job later.',
  AI_UNAVAILABLE: 'The extraction service is unavailable. Retry the job later.',
  AI_TIMEOUT: 'The extraction service did not answer in time. Retry the job later.',
  AI_INVALID_RESPONSE: 'No usable data could be extracted from the document.',
  AI_CONFIG_ERROR: 'The extraction service is misconfigured. Retry the job after it is fixed.',
  AI_REJECTED: 'The extraction service could not process this document.',
  AI_DEADLINE_EXCEEDED: 'Extraction did not finish in time. Retry the job later.',
  // Submission (T17, ADR-0002). The extraction is kept; only the submission needs a retry.
  VENDOR_UNAVAILABLE: 'The vendor service is unavailable. Retry the job later.',
  VENDOR_RATE_LIMITED: 'The vendor service is rate limited. Retry the job later.',
  VENDOR_REJECTED: 'The vendor rejected the submitted data.',
} as const;

export type ErrorCode = keyof typeof SAFE_MESSAGES;

/** Error code used when an HTTP status is raised without an explicit code. */
export const CODE_BY_STATUS: Readonly<Record<number, ErrorCode>> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'VALIDATION_FAILED',
  429: 'TOO_MANY_REQUESTS',
  503: 'SERVICE_UNAVAILABLE',
};

export function codeForStatus(status: number): ErrorCode {
  return CODE_BY_STATUS[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST');
}
