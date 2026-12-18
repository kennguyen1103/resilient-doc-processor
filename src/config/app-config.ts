import { envSchema, type MOCK_GEMINI_SCENARIOS } from './env.schema';

export type NodeEnv = 'development' | 'test' | 'production';
export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
export type GeminiMode = 'real' | 'mock';
export type MockGeminiScenario = (typeof MOCK_GEMINI_SCENARIOS)[number];

/**
 * Validated application configuration. Also the DI token: inject `AppConfig` in services,
 * replace it in tests with `Test.overrideProvider(AppConfig)`.
 */
export abstract class AppConfig {
  abstract readonly nodeEnv: NodeEnv;
  abstract readonly port: number;
  abstract readonly logLevel: LogLevel;
  abstract readonly gemini: {
    readonly mode: GeminiMode;
    readonly apiKey: string | undefined;
    /** Model name, e.g. `gemini-3.8-flash`; also checked once at worker start in real mode. */
    readonly model: string;
    /** REST base URL up to the API version, without a trailing slash. */
    readonly baseUrl: string;
    /** Each Gemini call is cancelled after this long (never longer than the stage deadline). */
    readonly callTimeoutMs: number;
    /** Added to `RetryInfo.retryDelay`, which is truncated to whole seconds. */
    readonly retryDelaySafetyMs: number;
    /** Queue-wide limiter: at most `rateLimitMax` calls per `rateLimitWindowMs`, all workers together. */
    readonly rateLimitMax: number;
    readonly rateLimitWindowMs: number;
    /** Settings of the mock adapter, used only when `mode` is `mock`. */
    readonly mock: {
      readonly scenario: MockGeminiScenario;
      /** `*_then_success` scenarios fail attempts 1..failures. */
      readonly failures: number;
      /** `RetryInfo.retryDelay` of the simulated 429. */
      readonly retryDelaySeconds: number;
      /** Simulated response time of every call. */
      readonly latencyMs: number;
    };
  };
  abstract readonly db: {
    readonly host: string;
    readonly port: number;
    readonly username: string;
    readonly password: string;
    readonly database: string;
  };
  abstract readonly redis: {
    readonly host: string;
    readonly port: number;
  };
  abstract readonly queue: {
    /** Age after which completed and failed BullMQ jobs are removed. */
    readonly jobRetentionSeconds: number;
    readonly extractionConcurrency: number;
    readonly submissionConcurrency: number;
    /** Extraction stage deadline, counted from the first extraction run. */
    readonly extractionDeadlineMs: number;
    /** A `queue.add()` slower than this counts as failed. */
    readonly enqueueTimeoutMs: number;
  };
  abstract readonly health: {
    /** A dependency check slower than this counts as down. */
    readonly timeoutMs: number;
  };
  abstract readonly upload: {
    /** Directory for uploaded files; `document_jobs.storage_path` is relative to it. */
    readonly dir: string;
    readonly maxBytes: number;
  };
  abstract readonly retry: {
    /** First exponential backoff step when the server gave no delay. */
    readonly baseDelayMs: number;
    /** Upper bound of every retry delay. */
    readonly maxDelayMs: number;
    /** Random extra (0..this) added on top of a server-provided delay. */
    readonly serverDelayJitterMs: number;
  };
  abstract readonly vendor: {
    /** Vendor API origin, without a trailing slash. */
    readonly baseUrl: string;
    /** Each vendor call is cancelled after this long. */
    readonly timeoutMs: number;
    /** Sends per job for retryable errors, first send included. */
    readonly maxAttempts: number;
    /** Upper bound of a submission retry delay (no stage deadline for submission). */
    readonly retryMaxDelayMs: number;
  };
}

/** Thrown when the environment is invalid. The message lists variable names and rules only. */
export class ConfigValidationError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigValidationError';
  }
}

/** Parses and validates the environment. Empty strings count as unset (`KEY=` in .env). */
export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );
    throw new ConfigValidationError(problems);
  }
  const e = result.data;
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    gemini: {
      mode: e.GEMINI_MODE,
      apiKey: e.GEMINI_API_KEY,
      model: e.GEMINI_MODEL,
      baseUrl: e.GEMINI_BASE_URL.replace(/\/+$/, ''),
      callTimeoutMs: e.GEMINI_CALL_TIMEOUT_MS,
      retryDelaySafetyMs: e.GEMINI_RETRY_DELAY_SAFETY_MS,
      rateLimitMax: e.GEMINI_RATE_LIMIT_MAX,
      rateLimitWindowMs: e.GEMINI_RATE_LIMIT_WINDOW_MS,
      mock: {
        scenario: e.MOCK_GEMINI_SCENARIO,
        failures: e.MOCK_GEMINI_FAILURES,
        retryDelaySeconds: e.MOCK_GEMINI_RETRY_DELAY_S,
        latencyMs: e.MOCK_GEMINI_LATENCY_MS,
      },
    },
    db: {
      host: e.DB_HOST,
      port: e.DB_PORT,
      username: e.DB_USER,
      password: e.DB_PASSWORD,
      database: e.DB_NAME,
    },
    redis: { host: e.REDIS_HOST, port: e.REDIS_PORT },
    queue: {
      jobRetentionSeconds: e.QUEUE_JOB_RETENTION_SECONDS,
      extractionConcurrency: e.EXTRACTION_CONCURRENCY,
      submissionConcurrency: e.SUBMISSION_CONCURRENCY,
      extractionDeadlineMs: e.EXTRACTION_DEADLINE_MS,
      enqueueTimeoutMs: e.ENQUEUE_TIMEOUT_MS,
    },
    health: { timeoutMs: e.HEALTH_CHECK_TIMEOUT_MS },
    upload: { dir: e.UPLOAD_DIR, maxBytes: e.MAX_UPLOAD_BYTES },
    retry: {
      baseDelayMs: e.RETRY_BASE_DELAY_MS,
      maxDelayMs: e.RETRY_MAX_DELAY_MS,
      serverDelayJitterMs: e.RETRY_SERVER_DELAY_JITTER_MS,
    },
    vendor: {
      baseUrl: e.VENDOR_BASE_URL.replace(/\/+$/, ''),
      timeoutMs: e.VENDOR_TIMEOUT_MS,
      maxAttempts: e.VENDOR_MAX_ATTEMPTS,
      retryMaxDelayMs: e.VENDOR_RETRY_MAX_DELAY_MS,
    },
  };
}

/** For the entrypoints: validates before Nest boots, prints the problems and exits on failure. */
export function loadConfigOrExit(env: NodeJS.ProcessEnv = process.env): AppConfig {
  try {
    return loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
}
