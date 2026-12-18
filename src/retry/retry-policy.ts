import type { AiErrorCode } from '../ai-extraction/ports/ai-error';
import type { Clock } from '../common/clock';
import type { VendorErrorCode } from '../vendor-submission/ports/vendor-error';

/** What the policy needs from a classified error. `ClassifiedAiError` and `ClassifiedVendorError` fit. */
export interface RetryableFailure {
  readonly code: string;
  readonly retryable: boolean;
  /** Delay the server asked for (Retry-After or RetryInfo, safety margin already included). */
  readonly serverDelayMs?: number;
}

export interface RetryPolicyOptions {
  /** First backoff step when the server gave no delay. */
  readonly baseDelayMs: number;
  /** Upper bound of every delay, server delay included. */
  readonly maxDelayMs: number;
  /** Random extra added on top of a server delay, so jobs limited together spread apart. */
  readonly serverDelayJitterMs: number;
  /** Attempts allowed per error code, first call included. A code that is not listed gets 1. */
  readonly maxAttempts: Readonly<Record<string, number>>;
}

/** Max attempts per extraction error code (ADR-0001). */
export const AI_MAX_ATTEMPTS: Readonly<Record<AiErrorCode, number>> = {
  AI_RATE_LIMITED: 6,
  AI_UNAVAILABLE: 5,
  AI_TIMEOUT: 3,
  AI_INVALID_RESPONSE: 3,
  AI_QUOTA_EXHAUSTED: 1,
  AI_CONFIG_ERROR: 1,
  AI_REJECTED: 1,
  AI_DEADLINE_EXCEEDED: 1,
};

/** Max attempts per vendor error code (ADR-0002): `VENDOR_MAX_ATTEMPTS` for retryable codes. */
export function vendorMaxAttempts(maxAttempts: number): Readonly<Record<VendorErrorCode, number>> {
  return {
    VENDOR_UNAVAILABLE: maxAttempts,
    VENDOR_RATE_LIMITED: maxAttempts,
    VENDOR_REJECTED: 1,
  };
}

export type RetryFailReason = 'NOT_RETRYABLE' | 'MAX_ATTEMPTS' | 'DEADLINE_EXCEEDED';

export type RetryDecision =
  | { readonly action: 'retry'; readonly delayMs: number; readonly retryAt: Date }
  | { readonly action: 'fail'; readonly reason: RetryFailReason };

export interface RetryInput {
  readonly error: RetryableFailure;
  /** 1-based number of the attempt that just failed. */
  readonly attemptNo: number;
  /** Stage deadline; a retry that would start after it is not scheduled. */
  readonly deadlineAt?: Date;
}

/**
 * Decides whether a failed attempt is retried and when (ADR-0001). Pure: time comes from the
 * injected `Clock` and randomness from the injected `random()`, so tests are deterministic.
 *
 * - Server delay known: follow it and add jitter on top (never subtract).
 * - Otherwise: exponential backoff with equal jitter.
 * - Every delay is capped at `maxDelayMs`.
 */
export class RetryPolicy {
  constructor(
    private readonly options: RetryPolicyOptions,
    private readonly clock: Clock,
    private readonly random: () => number = Math.random,
  ) {}

  decide({ error, attemptNo, deadlineAt }: RetryInput): RetryDecision {
    if (!error.retryable) return { action: 'fail', reason: 'NOT_RETRYABLE' };

    const maxAttempts = this.options.maxAttempts[error.code] ?? 1;
    if (attemptNo >= maxAttempts) return { action: 'fail', reason: 'MAX_ATTEMPTS' };

    const delayMs = Math.min(this.delayFor(error, attemptNo), this.options.maxDelayMs);
    const retryAt = new Date(this.clock.now().getTime() + delayMs);
    if (deadlineAt && retryAt.getTime() > deadlineAt.getTime()) {
      return { action: 'fail', reason: 'DEADLINE_EXCEEDED' };
    }
    return { action: 'retry', delayMs, retryAt };
  }

  private delayFor(error: RetryableFailure, attemptNo: number): number {
    const { baseDelayMs, maxDelayMs, serverDelayJitterMs } = this.options;
    if (error.serverDelayMs !== undefined) {
      return error.serverDelayMs + Math.floor(this.random() * serverDelayJitterMs);
    }
    const exponential = Math.min(baseDelayMs * 2 ** (attemptNo - 1), maxDelayMs);
    return Math.floor(exponential * (0.5 + 0.5 * this.random()));
  }
}
