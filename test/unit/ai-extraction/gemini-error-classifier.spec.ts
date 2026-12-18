import {
  classifyGeminiHttpError,
  geminiNetworkError,
  geminiTimeoutError,
  parseDuration,
  parseRetryAfter,
} from '../../../src/ai-extraction/adapters/gemini-error-classifier';
import type { AiErrorCode } from '../../../src/ai-extraction/ports/ai-error';
import {
  geminiFixture,
  geminiFixtureStatus,
  geminiHeaders,
  type GeminiFixture,
} from '../../support/gemini-fixtures';

const NOW = new Date('2026-12-17T10:00:00.000Z');
const OPTIONS = { retryDelaySafetyMs: 1000, now: NOW };

function classify(name: GeminiFixture, headers: Record<string, string> = {}) {
  return classifyGeminiHttpError(
    {
      status: geminiFixtureStatus(name),
      headers: geminiHeaders(name, headers),
      body: geminiFixture(name),
    },
    OPTIONS,
  );
}

describe('classifyGeminiHttpError', () => {
  it.each<[GeminiFixture, AiErrorCode, boolean, string]>([
    ['429-rate-limited', 'AI_RATE_LIMITED', true, 'http_429 RESOURCE_EXHAUSTED'],
    ['429-per-day-quota', 'AI_QUOTA_EXHAUSTED', false, 'http_429 RESOURCE_EXHAUSTED'],
    ['503-unavailable', 'AI_UNAVAILABLE', true, 'http_503 UNAVAILABLE'],
    ['404-model-not-found', 'AI_CONFIG_ERROR', false, 'http_404 NOT_FOUND'],
    [
      '401-unauthenticated',
      'AI_CONFIG_ERROR',
      false,
      'http_401 UNAUTHENTICATED ACCESS_TOKEN_TYPE_UNSUPPORTED',
    ],
    ['400-invalid-argument', 'AI_REJECTED', false, 'http_400 INVALID_ARGUMENT'],
  ])('%s -> %s (retryable=%p)', (name, code, retryable, detail) => {
    const error = classify(name);
    expect(error).toMatchObject({ code, retryable, httpStatus: geminiFixtureStatus(name), detail });
  });

  it('follows RetryInfo.retryDelay "13s" plus the safety margin', () => {
    expect(classify('429-rate-limited').serverDelayMs).toBe(14_000);
  });

  it('prefers a Retry-After header in seconds over RetryInfo', () => {
    expect(classify('429-rate-limited', { 'retry-after': '30' }).serverDelayMs).toBe(30_000);
  });

  it('prefers a Retry-After header as an HTTP date over RetryInfo', () => {
    const at = new Date(NOW.getTime() + 45_000).toUTCString();
    expect(classify('429-rate-limited', { 'retry-after': at }).serverDelayMs).toBe(45_000);
  });

  it('has no server delay for the 503 without Retry-After (backoff applies)', () => {
    expect(classify('503-unavailable').serverDelayMs).toBeUndefined();
  });

  it('honours Retry-After on a 503 from a gateway', () => {
    expect(classify('503-unavailable', { 'retry-after': '5' }).serverDelayMs).toBe(5000);
  });

  it('gives no server delay to non-retryable codes', () => {
    expect(classify('429-per-day-quota').serverDelayMs).toBeUndefined();
  });

  it('treats 400 API_KEY_INVALID as a configuration error (documented shape, not captured)', () => {
    const body = {
      error: {
        code: 400,
        message: 'API key not valid. Please pass a valid API key.',
        status: 'INVALID_ARGUMENT',
        details: [
          { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' },
        ],
      },
    };
    const error = classifyGeminiHttpError({ status: 400, headers: new Headers(), body }, OPTIONS);
    expect(error.code).toBe('AI_CONFIG_ERROR');
  });

  it.each([
    [408, 'AI_UNAVAILABLE'],
    [500, 'AI_UNAVAILABLE'],
    [502, 'AI_UNAVAILABLE'],
    [403, 'AI_CONFIG_ERROR'],
    [413, 'AI_REJECTED'],
  ])('maps HTTP %i without a JSON body to %s', (status, code) => {
    const error = classifyGeminiHttpError(
      { status, headers: new Headers(), body: '<html>Bad Gateway</html>' },
      OPTIONS,
    );
    expect(error).toMatchObject({ code, detail: `http_${status}` });
  });

  it.each<GeminiFixture>([
    '429-rate-limited',
    '429-per-day-quota',
    '503-unavailable',
    '404-model-not-found',
    '401-unauthenticated',
    '400-invalid-argument',
  ])('keeps the upstream message of %s out of the error', (name) => {
    const error = classify(name);
    const upstream = (geminiFixture(name).error as { message: string }).message;
    const serialized = JSON.stringify({ ...error, message: error.message });
    expect(serialized).not.toContain(upstream);
    expect(error.detail).not.toMatch(/gemini-|quota|API key|retry in/i);
    expect(error.cause).toBeUndefined();
  });

  it('keeps free text in the status field out of the detail', () => {
    const error = classifyGeminiHttpError(
      { status: 500, headers: new Headers(), body: { error: { status: 'secret model gemini-x' } } },
      OPTIONS,
    );
    expect(error.detail).toBe('http_500');
  });
});

describe('parseRetryAfter', () => {
  it.each<[string | null, number | undefined]>([
    [null, undefined],
    ['0', 0],
    ['120', 120_000],
    [' 7 ', 7000],
    ['Thu, 17 Dec 2026 10:00:10 GMT', 10_000],
    ['Thu, 17 Dec 2026 09:59:00 GMT', 0],
    ['soon', undefined],
  ])('%p -> %p', (value, expected) => {
    expect(parseRetryAfter(value, NOW)).toBe(expected);
  });
});

describe('parseDuration', () => {
  it.each<[string | undefined, number | undefined]>([
    [undefined, undefined],
    ['13s', 13_000],
    ['13.93s', 13_930],
    ['0.0001s', 1],
    ['13', undefined],
    ['1m', undefined],
  ])('%p -> %p', (value, expected) => {
    expect(parseDuration(value)).toBe(expected);
  });
});

describe('geminiNetworkError / geminiTimeoutError', () => {
  it('maps a fetch failure to AI_UNAVAILABLE with the errno code only', () => {
    const cause = new TypeError('fetch failed', {
      cause: Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:443'), {
        code: 'ECONNREFUSED',
      }),
    });
    const error = geminiNetworkError(cause);
    expect(error).toMatchObject({
      code: 'AI_UNAVAILABLE',
      retryable: true,
      detail: 'network ECONNREFUSED',
    });
    expect(error.httpStatus).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain('10.0.0.1');
  });

  it('maps an abort to AI_TIMEOUT', () => {
    expect(geminiTimeoutError(5000)).toMatchObject({
      code: 'AI_TIMEOUT',
      retryable: true,
      detail: 'timeout_after_ms=5000',
    });
  });
});
