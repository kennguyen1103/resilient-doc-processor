import { SAFE_MESSAGES, type ErrorCode } from './safe-messages';

/**
 * An expected error with a code the client may see. The response message always comes from
 * SAFE_MESSAGES; `cause` is for server-side logs only.
 */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly httpStatus: number,
    options?: { cause?: unknown },
  ) {
    super(SAFE_MESSAGES[code], options);
    this.name = 'AppError';
  }
}
