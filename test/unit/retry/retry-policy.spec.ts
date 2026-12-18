import { ClassifiedAiError, type AiErrorCode } from '../../../src/ai-extraction/ports/ai-error';
import type { Clock } from '../../../src/common/clock';
import { ClassifiedVendorError } from '../../../src/vendor-submission/ports/vendor-error';
import {
  AI_MAX_ATTEMPTS,
  RetryPolicy,
  vendorMaxAttempts,
  type RetryDecision,
  type RetryPolicyOptions,
} from '../../../src/retry/retry-policy';

const NOW = new Date('2026-12-18T10:00:00.000Z');
const clock: Clock = { now: () => NOW };

const OPTIONS: RetryPolicyOptions = {
  baseDelayMs: 2_000,
  maxDelayMs: 300_000,
  serverDelayJitterMs: 3_000,
  maxAttempts: AI_MAX_ATTEMPTS,
};

function policy(random = 0, options: Partial<RetryPolicyOptions> = {}): RetryPolicy {
  return new RetryPolicy({ ...OPTIONS, ...options }, clock, () => random);
}

function delayOf(decision: RetryDecision): number {
  if (decision.action !== 'retry') throw new Error(`expected retry, got ${decision.reason}`);
  return decision.delayMs;
}

const rateLimited = (serverDelayMs?: number) =>
  new ClassifiedAiError('AI_RATE_LIMITED', { httpStatus: 429, serverDelayMs });
const unavailable = () => new ClassifiedAiError('AI_UNAVAILABLE', { httpStatus: 503 });

describe('RetryPolicy', () => {
  describe('server delay', () => {
    it('follows the server delay, with no jitter when random() is 0', () => {
      expect(delayOf(policy(0).decide({ error: rateLimited(14_000), attemptNo: 1 }))).toBe(14_000);
    });

    it('adds jitter on top of the server delay, never below it', () => {
      const delay = delayOf(policy(0.999).decide({ error: rateLimited(14_000), attemptNo: 1 }));
      expect(delay).toBeGreaterThanOrEqual(14_000);
      expect(delay).toBeLessThanOrEqual(17_000);
      expect(delay).toBe(14_000 + Math.floor(0.999 * 3_000));
    });

    it('follows the server delay even when backoff would be longer', () => {
      // Backoff for attempt 5 would be at least 16 s.
      expect(delayOf(policy(0).decide({ error: rateLimited(1_000), attemptNo: 5 }))).toBe(1_000);
    });

    it('spreads jobs that were rate limited at the same moment', () => {
      const a = policy(0.1).decide({ error: rateLimited(14_000), attemptNo: 1 });
      const b = policy(0.9).decide({ error: rateLimited(14_000), attemptNo: 1 });
      expect(delayOf(a)).not.toBe(delayOf(b));
    });

    it('caps a long server delay at maxDelayMs', () => {
      expect(delayOf(policy(0.5).decide({ error: rateLimited(3_600_000), attemptNo: 1 }))).toBe(
        300_000,
      );
    });
  });

  describe('exponential backoff without a server delay', () => {
    it.each([
      [1, 1_000, 2_000],
      [2, 2_000, 4_000],
      [3, 4_000, 8_000],
    ])('attempt %i waits between %i and %i ms (equal jitter)', (attemptNo, low, high) => {
      expect(delayOf(policy(0).decide({ error: unavailable(), attemptNo }))).toBe(low);
      expect(delayOf(policy(1).decide({ error: unavailable(), attemptNo }))).toBe(high);
    });

    it('caps the backoff at maxDelayMs', () => {
      const p = policy(1, { maxAttempts: { AI_UNAVAILABLE: 100 } });
      expect(delayOf(p.decide({ error: unavailable(), attemptNo: 30 }))).toBe(300_000);
    });

    it('sets retryAt to now + delay', () => {
      const decision = policy(0).decide({ error: unavailable(), attemptNo: 2 });
      expect(decision).toEqual({
        action: 'retry',
        delayMs: 2_000,
        retryAt: new Date(NOW.getTime() + 2_000),
      });
    });
  });

  describe('max attempts', () => {
    it('retries AI_RATE_LIMITED after attempt 5 and fails after attempt 6', () => {
      expect(policy().decide({ error: rateLimited(14_000), attemptNo: 5 }).action).toBe('retry');
      expect(policy().decide({ error: rateLimited(14_000), attemptNo: 6 })).toEqual({
        action: 'fail',
        reason: 'MAX_ATTEMPTS',
      });
    });

    it('applies the per-code limits UNAVAILABLE 5, TIMEOUT 3, INVALID_RESPONSE 3', () => {
      const limits: [AiErrorCode, number][] = [
        ['AI_UNAVAILABLE', 5],
        ['AI_TIMEOUT', 3],
        ['AI_INVALID_RESPONSE', 3],
      ];
      for (const [code, max] of limits) {
        const error = new ClassifiedAiError(code);
        expect(policy().decide({ error, attemptNo: max - 1 }).action).toBe('retry');
        expect(policy().decide({ error, attemptNo: max })).toEqual({
          action: 'fail',
          reason: 'MAX_ATTEMPTS',
        });
      }
    });

    it('fails non-retryable codes on the first attempt', () => {
      for (const code of ['AI_QUOTA_EXHAUSTED', 'AI_CONFIG_ERROR', 'AI_REJECTED'] as const) {
        expect(policy().decide({ error: new ClassifiedAiError(code), attemptNo: 1 })).toEqual({
          action: 'fail',
          reason: 'NOT_RETRYABLE',
        });
      }
    });

    it('allows a single attempt for a code missing from maxAttempts', () => {
      const p = policy(0, { maxAttempts: {} });
      expect(p.decide({ error: { code: 'UNKNOWN', retryable: true }, attemptNo: 1 })).toEqual({
        action: 'fail',
        reason: 'MAX_ATTEMPTS',
      });
    });
  });

  describe('deadline', () => {
    it('fails with DEADLINE_EXCEEDED when the retry would start after the deadline', () => {
      const deadlineAt = new Date(NOW.getTime() + 10_000);
      expect(policy(0).decide({ error: rateLimited(14_000), attemptNo: 1, deadlineAt })).toEqual({
        action: 'fail',
        reason: 'DEADLINE_EXCEEDED',
      });
    });

    it('still retries when the retry starts exactly at the deadline', () => {
      const deadlineAt = new Date(NOW.getTime() + 14_000);
      expect(
        policy(0).decide({ error: rateLimited(14_000), attemptNo: 1, deadlineAt }).action,
      ).toBe('retry');
    });

    it('does not check a deadline when none is given (submission stage)', () => {
      const p = policy(1, { maxAttempts: { VENDOR_UNAVAILABLE: 8 }, maxDelayMs: 600_000 });
      const decision = p.decide({
        error: { code: 'VENDOR_UNAVAILABLE', retryable: true },
        attemptNo: 7,
      });
      expect(delayOf(decision)).toBe(128_000);
    });
  });

  it('ADR example: retryDelay 13 s + 1 s margin every time gives 5 retries of 14-17 s, then fails', () => {
    const randoms = [0, 0.25, 0.5, 0.75, 0.999];
    let next = 0;
    const p = new RetryPolicy(OPTIONS, clock, () => randoms[next++ % randoms.length]);
    const deadlineAt = new Date(NOW.getTime() + 15 * 60_000);

    const delays: number[] = [];
    let decision = p.decide({ error: rateLimited(14_000), attemptNo: 1, deadlineAt });
    for (let attemptNo = 2; decision.action === 'retry'; attemptNo++) {
      delays.push(decision.delayMs);
      decision = p.decide({ error: rateLimited(14_000), attemptNo, deadlineAt });
    }

    expect(delays).toHaveLength(5);
    for (const delay of delays) {
      expect(delay).toBeGreaterThanOrEqual(14_000);
      expect(delay).toBeLessThanOrEqual(17_000);
    }
    expect(decision).toEqual({ action: 'fail', reason: 'MAX_ATTEMPTS' });
  });

  describe('vendor limits', () => {
    const vendor = (random = 0) =>
      policy(random, { maxDelayMs: 600_000, maxAttempts: vendorMaxAttempts(8) });

    it('retries VENDOR_UNAVAILABLE and VENDOR_RATE_LIMITED up to VENDOR_MAX_ATTEMPTS', () => {
      for (const code of ['VENDOR_UNAVAILABLE', 'VENDOR_RATE_LIMITED'] as const) {
        const error = new ClassifiedVendorError(code);
        expect(vendor().decide({ error, attemptNo: 7 }).action).toBe('retry');
        expect(vendor().decide({ error, attemptNo: 8 })).toEqual({
          action: 'fail',
          reason: 'MAX_ATTEMPTS',
        });
      }
    });

    it('fails VENDOR_REJECTED on the first attempt', () => {
      const error = new ClassifiedVendorError('VENDOR_REJECTED', { httpStatus: 422 });
      expect(vendor().decide({ error, attemptNo: 1 })).toEqual({
        action: 'fail',
        reason: 'NOT_RETRYABLE',
      });
    });

    it('caps the backoff at the vendor delay cap', () => {
      const error = new ClassifiedVendorError('VENDOR_UNAVAILABLE', { httpStatus: 503 });
      expect(delayOf(vendor(1).decide({ error, attemptNo: 7 }))).toBe(2_000 * 2 ** 6);
      expect(
        delayOf(
          policy(1, { maxDelayMs: 100_000, maxAttempts: vendorMaxAttempts(8) }).decide({
            error,
            attemptNo: 7,
          }),
        ),
      ).toBe(100_000);
    });
  });
});
