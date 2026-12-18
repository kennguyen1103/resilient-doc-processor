import { ConfigValidationError, loadConfig } from '../../../src/config/app-config';

/** The only variable without a default. */
const REQUIRED = { DB_PASSWORD: 'db-secret-pw' };

function problemsFor(env: NodeJS.ProcessEnv): readonly string[] {
  try {
    loadConfig({ ...REQUIRED, ...env });
  } catch (error) {
    if (error instanceof ConfigValidationError) return error.problems;
    throw error;
  }
  throw new Error('expected loadConfig to throw');
}

describe('loadConfig', () => {
  it('applies safe defaults when only the required variables are set', () => {
    expect(loadConfig(REQUIRED)).toEqual({
      nodeEnv: 'development',
      port: 3000,
      logLevel: 'info',
      gemini: {
        mode: 'mock',
        apiKey: undefined,
        model: 'gemini-3.8-flash',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        callTimeoutMs: 180000,
        retryDelaySafetyMs: 1000,
        rateLimitMax: 5,
        rateLimitWindowMs: 60000,
        mock: { scenario: 'success', failures: 3, retryDelaySeconds: 13, latencyMs: 200 },
      },
      db: {
        host: 'localhost',
        port: 3306,
        username: 'docproc',
        password: 'db-secret-pw',
        database: 'docproc',
      },
      redis: { host: 'localhost', port: 6379 },
      queue: {
        jobRetentionSeconds: 604800,
        extractionConcurrency: 2,
        submissionConcurrency: 2,
        extractionDeadlineMs: 900000,
        enqueueTimeoutMs: 2000,
      },
      health: { timeoutMs: 2000 },
      upload: { dir: './uploads', maxBytes: 10485760 },
      retry: { baseDelayMs: 2000, maxDelayMs: 300000, serverDelayJitterMs: 3000 },
      vendor: {
        baseUrl: 'http://localhost:4000',
        timeoutMs: 10000,
        maxAttempts: 8,
        retryMaxDelayMs: 600000,
      },
    });
  });

  it('parses the Redis, queue and health settings', () => {
    const config = loadConfig({
      ...REQUIRED,
      REDIS_HOST: 'redis',
      REDIS_PORT: '6380',
      QUEUE_JOB_RETENTION_SECONDS: '3600',
      EXTRACTION_CONCURRENCY: '4',
      SUBMISSION_CONCURRENCY: '3',
      HEALTH_CHECK_TIMEOUT_MS: '500',
      ENQUEUE_TIMEOUT_MS: '300',
      EXTRACTION_DEADLINE_MS: '1500',
    });
    expect(config.redis).toEqual({ host: 'redis', port: 6380 });
    expect(config.queue).toEqual({
      jobRetentionSeconds: 3600,
      extractionConcurrency: 4,
      submissionConcurrency: 3,
      extractionDeadlineMs: 1500,
      enqueueTimeoutMs: 300,
    });
    expect(config.health).toEqual({ timeoutMs: 500 });
  });

  it('parses the upload settings', () => {
    const config = loadConfig({
      ...REQUIRED,
      UPLOAD_DIR: '/app/uploads',
      MAX_UPLOAD_BYTES: '1024',
    });
    expect(config.upload).toEqual({ dir: '/app/uploads', maxBytes: 1024 });
  });

  it('parses the retry settings, and allows zero server-delay jitter', () => {
    const config = loadConfig({
      ...REQUIRED,
      RETRY_BASE_DELAY_MS: '50',
      RETRY_MAX_DELAY_MS: '1000',
      RETRY_SERVER_DELAY_JITTER_MS: '0',
    });
    expect(config.retry).toEqual({ baseDelayMs: 50, maxDelayMs: 1000, serverDelayJitterMs: 0 });
  });

  it('parses the vendor settings and drops a trailing slash from the base URL', () => {
    const config = loadConfig({
      ...REQUIRED,
      VENDOR_BASE_URL: 'http://mock-vendor:4000/',
      VENDOR_TIMEOUT_MS: '2500',
      VENDOR_MAX_ATTEMPTS: '3',
      VENDOR_RETRY_MAX_DELAY_MS: '60000',
    });
    expect(config.vendor).toEqual({
      baseUrl: 'http://mock-vendor:4000',
      timeoutMs: 2500,
      maxAttempts: 3,
      retryMaxDelayMs: 60000,
    });
  });

  it('rejects invalid vendor settings without echoing the values', () => {
    expect(
      problemsFor({
        VENDOR_BASE_URL: 'ftp://secret-host',
        VENDOR_TIMEOUT_MS: '0',
        VENDOR_MAX_ATTEMPTS: '0',
        VENDOR_RETRY_MAX_DELAY_MS: 'soon',
      }),
    ).toEqual([
      'VENDOR_BASE_URL: must be an http(s) URL',
      'VENDOR_TIMEOUT_MS: must be a positive integer',
      'VENDOR_MAX_ATTEMPTS: must be a positive integer',
      'VENDOR_RETRY_MAX_DELAY_MS: must be a positive integer',
    ]);
  });

  it('parses the Gemini rate limiter settings', () => {
    const config = loadConfig({
      ...REQUIRED,
      GEMINI_RATE_LIMIT_MAX: '10',
      GEMINI_RATE_LIMIT_WINDOW_MS: '1000',
    });
    expect(config.gemini).toMatchObject({ rateLimitMax: 10, rateLimitWindowMs: 1000 });
  });

  it('requires RETRY_SERVER_DELAY_JITTER_MS to be a non-negative integer', () => {
    for (const value of ['abc', '-1', '1.5']) {
      expect(problemsFor({ RETRY_SERVER_DELAY_JITTER_MS: value })).toEqual([
        'RETRY_SERVER_DELAY_JITTER_MS: must be a non-negative integer',
      ]);
    }
  });

  it.each([
    'RETRY_BASE_DELAY_MS',
    'RETRY_MAX_DELAY_MS',
    'QUEUE_JOB_RETENTION_SECONDS',
    'EXTRACTION_CONCURRENCY',
    'SUBMISSION_CONCURRENCY',
    'EXTRACTION_DEADLINE_MS',
    'GEMINI_RATE_LIMIT_MAX',
    'GEMINI_RATE_LIMIT_WINDOW_MS',
    'HEALTH_CHECK_TIMEOUT_MS',
    'ENQUEUE_TIMEOUT_MS',
    'MAX_UPLOAD_BYTES',
  ])('requires %s to be a positive integer', (name) => {
    for (const value of ['abc', '0', '-1', '1.5']) {
      expect(problemsFor({ [name]: value })).toEqual([`${name}: must be a positive integer`]);
    }
  });

  it.each(['abc', '0', '70000'])('rejects REDIS_PORT=%s', (port) => {
    expect(problemsFor({ REDIS_PORT: port })).toEqual([
      'REDIS_PORT: must be an integer between 1 and 65535',
    ]);
  });

  it('parses the MySQL settings', () => {
    const config = loadConfig({
      DB_HOST: 'mysql',
      DB_PORT: '3307',
      DB_USER: 'app',
      DB_PASSWORD: 'pw',
      DB_NAME: 'docs',
    });
    expect(config.db).toEqual({
      host: 'mysql',
      port: 3307,
      username: 'app',
      password: 'pw',
      database: 'docs',
    });
  });

  it('requires DB_PASSWORD, and treats an empty one as missing', () => {
    expect(problemsFor({ DB_PASSWORD: undefined })).toEqual(['DB_PASSWORD: is required']);
    expect(problemsFor({ DB_PASSWORD: '' })).toEqual(['DB_PASSWORD: is required']);
  });

  it.each(['abc', '0', '70000'])('rejects DB_PORT=%s', (port) => {
    expect(problemsFor({ DB_PORT: port })).toEqual([
      'DB_PORT: must be an integer between 1 and 65535',
    ]);
  });

  it('parses provided values', () => {
    const config = loadConfig({
      ...REQUIRED,
      NODE_ENV: 'production',
      PORT: '8080',
      LOG_LEVEL: 'warn',
      GEMINI_MODE: 'real',
      GEMINI_API_KEY: 'key-123',
    });
    expect(config).toMatchObject({ nodeEnv: 'production', port: 8080, logLevel: 'warn' });
    expect(config.gemini).toMatchObject({ mode: 'real', apiKey: 'key-123' });
  });

  it('parses the Gemini settings and drops a trailing slash from the base URL', () => {
    const config = loadConfig({
      ...REQUIRED,
      GEMINI_MODEL: 'gemini-x-pro',
      GEMINI_BASE_URL: 'http://localhost:9999/v1beta/',
      GEMINI_CALL_TIMEOUT_MS: '5000',
      GEMINI_RETRY_DELAY_SAFETY_MS: '0',
    });
    expect(config.gemini).toMatchObject({
      model: 'gemini-x-pro',
      baseUrl: 'http://localhost:9999/v1beta',
      callTimeoutMs: 5000,
      retryDelaySafetyMs: 0,
    });
  });

  it('rejects invalid Gemini settings without echoing the values', () => {
    expect(
      problemsFor({
        GEMINI_BASE_URL: 'ftp://secret-host',
        GEMINI_CALL_TIMEOUT_MS: '0',
        GEMINI_RETRY_DELAY_SAFETY_MS: '-1',
      }),
    ).toEqual([
      'GEMINI_BASE_URL: must be an http(s) URL',
      'GEMINI_CALL_TIMEOUT_MS: must be a positive integer',
      'GEMINI_RETRY_DELAY_SAFETY_MS: must be a non-negative integer',
    ]);
  });

  it('parses the mock Gemini settings', () => {
    const config = loadConfig({
      ...REQUIRED,
      MOCK_GEMINI_SCENARIO: 'rate_limit_then_success',
      MOCK_GEMINI_FAILURES: '0',
      MOCK_GEMINI_RETRY_DELAY_S: '2',
      MOCK_GEMINI_LATENCY_MS: '0',
    });
    expect(config.gemini.mock).toEqual({
      scenario: 'rate_limit_then_success',
      failures: 0,
      retryDelaySeconds: 2,
      latencyMs: 0,
    });
  });

  it('refuses an unknown MOCK_GEMINI_SCENARIO and lists the valid names (worker exits)', () => {
    expect(problemsFor({ MOCK_GEMINI_SCENARIO: 'rate_limit_sometimes' })).toEqual([
      'MOCK_GEMINI_SCENARIO: must be one of success, rate_limit_then_success, ' +
        'rate_limit_always, daily_quota_exhausted, unavailable_then_success, ' +
        'invalid_response, placeholder_values, slow',
    ]);
  });

  it('rejects negative or fractional mock Gemini knobs', () => {
    expect(
      problemsFor({
        MOCK_GEMINI_FAILURES: '-1',
        MOCK_GEMINI_RETRY_DELAY_S: '1.5',
        MOCK_GEMINI_LATENCY_MS: 'fast',
      }),
    ).toEqual([
      'MOCK_GEMINI_FAILURES: must be a non-negative integer',
      'MOCK_GEMINI_RETRY_DELAY_S: must be a non-negative integer',
      'MOCK_GEMINI_LATENCY_MS: must be a non-negative integer',
    ]);
  });

  it('requires GEMINI_API_KEY when GEMINI_MODE=real', () => {
    expect(problemsFor({ GEMINI_MODE: 'real' })).toEqual([
      'GEMINI_API_KEY: required when GEMINI_MODE=real',
    ]);
  });

  it('treats an empty GEMINI_API_KEY as missing', () => {
    expect(problemsFor({ GEMINI_MODE: 'real', GEMINI_API_KEY: '' })).toEqual([
      'GEMINI_API_KEY: required when GEMINI_MODE=real',
    ]);
  });

  it('refuses GEMINI_MODE=mock in production', () => {
    expect(problemsFor({ NODE_ENV: 'production' })).toEqual([
      'GEMINI_MODE: mock is not allowed when NODE_ENV=production',
    ]);
  });

  it.each(['abc', '0', '70000', '3.5'])('rejects PORT=%s', (port) => {
    expect(problemsFor({ PORT: port })).toEqual(['PORT: must be an integer between 1 and 65535']);
  });

  it('lists every problem, by variable name, without any of the values', () => {
    let error: unknown;
    try {
      loadConfig({
        NODE_ENV: 'staging-secret-env',
        PORT: 'not-a-port-value',
        LOG_LEVEL: 'loud-secret-level',
        GEMINI_MODE: 'turbo-secret-mode',
        GEMINI_API_KEY: 'super-secret-key',
        DB_PORT: 'db-port-secret',
        DB_PASSWORD: 'db-password-secret',
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigValidationError);
    const message = (error as Error).message;
    expect(message).toMatch(/^Invalid configuration:/);
    for (const name of ['NODE_ENV', 'PORT', 'LOG_LEVEL', 'GEMINI_MODE', 'DB_PORT']) {
      expect(message).toContain(`${name}:`);
    }
    for (const value of [
      'staging-secret-env',
      'not-a-port-value',
      'loud-secret-level',
      'turbo-secret-mode',
      'super-secret-key',
      'db-port-secret',
      'db-password-secret',
    ]) {
      expect(message).not.toContain(value);
    }
  });
});

describe('loadConfig cross-field rules', () => {
  it('are reported together with other invalid variables', () => {
    expect(problemsFor({ GEMINI_MODE: 'real', PORT: 'abc' })).toEqual([
      'PORT: must be an integer between 1 and 65535',
      'GEMINI_API_KEY: required when GEMINI_MODE=real',
    ]);
  });
});
