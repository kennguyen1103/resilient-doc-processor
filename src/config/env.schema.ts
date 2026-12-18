import { z } from 'zod';

/**
 * Environment variables, validated at startup.
 *
 * Every issue message is written here by hand and names the rule, never the received value,
 * so a validation error can be printed without leaking secrets or other configuration.
 */
const always = (): boolean => true;

const PORT_RULE = 'must be an integer between 1 and 65535';
const port = () =>
  z.coerce
    .number({ error: PORT_RULE })
    .int({ error: PORT_RULE })
    .min(1, { error: PORT_RULE })
    .max(65535, { error: PORT_RULE });
const positiveInt = (rule: string) =>
  z.coerce.number({ error: rule }).int({ error: rule }).min(1, { error: rule });
const POSITIVE_INT_RULE = 'must be a positive integer';
const NON_NEGATIVE_INT_RULE = 'must be a non-negative integer';
const nonNegativeInt = () =>
  z.coerce
    .number({ error: NON_NEGATIVE_INT_RULE })
    .int({ error: NON_NEGATIVE_INT_RULE })
    .min(0, { error: NON_NEGATIVE_INT_RULE });
const requiredString = () => z.string({ error: 'is required' }).min(1, { error: 'is required' });

/** Scenarios of the mock Gemini adapter (ADR-0003); used only when GEMINI_MODE=mock. */
export const MOCK_GEMINI_SCENARIOS = [
  'success',
  'rate_limit_then_success',
  'rate_limit_always',
  'daily_quota_exhausted',
  'unavailable_then_success',
  'invalid_response',
  'placeholder_values',
  'slow',
] as const;

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'], {
        error: 'must be one of development, test, production',
      })
      .default('development'),
    PORT: port().default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'], {
        error: 'must be one of fatal, error, warn, info, debug, trace, silent',
      })
      .default('info'),
    GEMINI_MODE: z.enum(['real', 'mock'], { error: 'must be one of real, mock' }).default('mock'),
    GEMINI_API_KEY: z.string({ error: 'must be a string' }).optional(),
    GEMINI_MODEL: requiredString().default('gemini-3.8-flash'),
    GEMINI_BASE_URL: z
      .url({ protocol: /^https?$/, error: 'must be an http(s) URL' })
      .default('https://generativelanguage.googleapis.com/v1beta'),
    // Per-call timeout (ADR-0001): a real call took ~126 s under high demand.
    GEMINI_CALL_TIMEOUT_MS: positiveInt(POSITIVE_INT_RULE).default(180_000),
    // Added to RetryInfo.retryDelay, which Gemini truncates to whole seconds.
    GEMINI_RETRY_DELAY_SAFETY_MS: nonNegativeInt().default(1000),
    // Mock Gemini adapter (GEMINI_MODE=mock). An unknown scenario stops the process at startup.
    MOCK_GEMINI_SCENARIO: z
      .enum(MOCK_GEMINI_SCENARIOS, {
        error: `must be one of ${MOCK_GEMINI_SCENARIOS.join(', ')}`,
      })
      .default('success'),
    // *_then_success scenarios fail attempts 1..N (attempt number stored in MySQL).
    MOCK_GEMINI_FAILURES: nonNegativeInt().default(3),
    // RetryInfo.retryDelay sent with the simulated 429, in seconds.
    MOCK_GEMINI_RETRY_DELAY_S: nonNegativeInt().default(13),
    // Simulated response time of every mock call.
    MOCK_GEMINI_LATENCY_MS: nonNegativeInt().default(200),
    DB_HOST: requiredString().default('localhost'),
    DB_PORT: port().default(3306),
    DB_USER: requiredString().default('docproc'),
    DB_PASSWORD: requiredString(),
    DB_NAME: requiredString().default('docproc'),
    REDIS_HOST: requiredString().default('localhost'),
    REDIS_PORT: port().default(6379),
    // Completed and failed BullMQ jobs are removed after this age (default 7 days).
    QUEUE_JOB_RETENTION_SECONDS: positiveInt(POSITIVE_INT_RULE).default(7 * 24 * 60 * 60),
    EXTRACTION_CONCURRENCY: positiveInt(POSITIVE_INT_RULE).default(2),
    // Extraction stage deadline, counted from the first run (ADR-0001, 15 min).
    EXTRACTION_DEADLINE_MS: positiveInt(POSITIVE_INT_RULE).default(15 * 60 * 1000),
    // Queue-wide limiter for Gemini calls, sized to the quota (free tier: 5 per minute).
    GEMINI_RATE_LIMIT_MAX: positiveInt(POSITIVE_INT_RULE).default(5),
    GEMINI_RATE_LIMIT_WINDOW_MS: positiveInt(POSITIVE_INT_RULE).default(60_000),
    SUBMISSION_CONCURRENCY: positiveInt(POSITIVE_INT_RULE).default(2),
    HEALTH_CHECK_TIMEOUT_MS: positiveInt(POSITIVE_INT_RULE).default(2000),
    // A queue.add() slower than this counts as failed (Redis unreachable): the upload gets 503.
    ENQUEUE_TIMEOUT_MS: positiveInt(POSITIVE_INT_RULE).default(2000),
    UPLOAD_DIR: requiredString().default('./uploads'),
    MAX_UPLOAD_BYTES: positiveInt(POSITIVE_INT_RULE).default(10 * 1024 * 1024),
    // Retry policy (ADR-0001): backoff base and cap, and jitter added on top of a server delay.
    RETRY_BASE_DELAY_MS: positiveInt(POSITIVE_INT_RULE).default(2000),
    RETRY_MAX_DELAY_MS: positiveInt(POSITIVE_INT_RULE).default(5 * 60 * 1000),
    RETRY_SERVER_DELAY_JITTER_MS: nonNegativeInt().default(3000),
    // Vendor API (ADR-0002): the real vendor, or mock-vendor locally and in tests.
    VENDOR_BASE_URL: z
      .url({ protocol: /^https?$/, error: 'must be an http(s) URL' })
      .default('http://localhost:4000'),
    // Each vendor call is cancelled after this long; the outcome is then unknown and resent.
    VENDOR_TIMEOUT_MS: positiveInt(POSITIVE_INT_RULE).default(10_000),
    // Submission retries (ADR-0002): attempts per job, first send included, and the delay cap.
    VENDOR_MAX_ATTEMPTS: positiveInt(POSITIVE_INT_RULE).default(8),
    VENDOR_RETRY_MAX_DELAY_MS: positiveInt(POSITIVE_INT_RULE).default(10 * 60 * 1000),
  })
  // `when: always` runs the cross-field rules even if another variable failed, so the
  // startup error lists every problem at once. The rules only compare known strings.
  .refine((env) => !(env.GEMINI_MODE === 'real' && !env.GEMINI_API_KEY), {
    path: ['GEMINI_API_KEY'],
    message: 'required when GEMINI_MODE=real',
    when: always,
  })
  .refine((env) => !(env.GEMINI_MODE === 'mock' && env.NODE_ENV === 'production'), {
    path: ['GEMINI_MODE'],
    message: 'mock is not allowed when NODE_ENV=production',
    when: always,
  });

export type Env = z.infer<typeof envSchema>;
