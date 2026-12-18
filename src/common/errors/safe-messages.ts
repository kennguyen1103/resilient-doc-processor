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
