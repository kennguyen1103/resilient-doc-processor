import { MockGeminiAdapter } from '../../../src/ai-extraction/adapters/mock-gemini.adapter';
import {
  DAILY_QUOTA_BODY,
  PLACEHOLDER_VALUES_BODY,
  RATE_LIMITED_BODY,
  SUCCESS_BODY,
  UNAVAILABLE_BODY,
} from '../../../src/ai-extraction/adapters/mock-gemini-responses';
import { ClassifiedAiError } from '../../../src/ai-extraction/ports/ai-error';
import type {
  ExtractionResult,
  ExtractOptions,
} from '../../../src/ai-extraction/ports/document-extraction.port';
import type { Clock } from '../../../src/common/clock';
import { geminiFixture, type GeminiFixture } from '../../support/gemini-fixtures';
import { createCapturingLogger } from '../../support/log-capture';
import { testConfig } from '../../support/test-config';

const NOW = new Date('2026-12-17T10:00:00.000Z');
const clock: Clock = { now: () => NOW };
const INPUT = { content: Buffer.from('%PDF-1.7 fake'), mimeType: 'application/pdf' };

function options(attemptNo = 1, timeoutMs = 60_000): ExtractOptions {
  return { timeoutMs, context: { jobId: 'job-1', attemptNo } };
}

function setup(env: NodeJS.ProcessEnv = {}) {
  const config = testConfig({
    GEMINI_MODE: 'mock',
    MOCK_GEMINI_LATENCY_MS: '0',
    GEMINI_RETRY_DELAY_SAFETY_MS: '1000',
    ...env,
  });
  const capture = createCapturingLogger('worker');
  return { adapter: new MockGeminiAdapter(config, clock, capture.logger), capture };
}

/** Runs `extract`, advancing fake timers until it settles. */
async function run(
  adapter: MockGeminiAdapter,
  opts: ExtractOptions = options(),
): Promise<ExtractionResult | ClassifiedAiError> {
  const settled = adapter.extract(INPUT, opts).then(
    (result) => result,
    (error: unknown) => {
      if (error instanceof ClassifiedAiError) return error;
      throw error;
    },
  );
  await jest.runAllTimersAsync();
  return settled;
}

async function errorOf(
  adapter: MockGeminiAdapter,
  opts?: ExtractOptions,
): Promise<ClassifiedAiError> {
  const outcome = await run(adapter, opts);
  if (!(outcome instanceof ClassifiedAiError)) throw new Error('expected a ClassifiedAiError');
  return outcome;
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('MockGeminiAdapter scenarios', () => {
  it('success → the extraction and meta of the recorded response', async () => {
    const { adapter } = setup({ MOCK_GEMINI_SCENARIO: 'success' });
    const result = await run(adapter);
    expect(result).not.toBeInstanceOf(ClassifiedAiError);
    expect(result).toMatchObject({
      extraction: { documentNumber: 'US-001', totalAmount: 154.06, taxAmount: 9.06 },
      meta: { modelVersion: 'gemini-3.8-flash', responseId: 'Uo0ja-GjL6G74t4PlMKS4AY' },
    });
  });

  it('rate_limit_always → AI_RATE_LIMITED with the RetryInfo delay plus the safety margin', async () => {
    const { adapter } = setup({ MOCK_GEMINI_SCENARIO: 'rate_limit_always' });
    for (const attemptNo of [1, 5, 50]) {
      const error = await errorOf(adapter, options(attemptNo));
      expect(error).toMatchObject({ code: 'AI_RATE_LIMITED', httpStatus: 429 });
      expect(error.serverDelayMs).toBe(13_000 + 1000);
    }
  });

  it('MOCK_GEMINI_RETRY_DELAY_S sets the 429 retry delay', async () => {
    const { adapter } = setup({
      MOCK_GEMINI_SCENARIO: 'rate_limit_always',
      MOCK_GEMINI_RETRY_DELAY_S: '2',
    });
    expect((await errorOf(adapter)).serverDelayMs).toBe(2000 + 1000);
  });

  it('daily_quota_exhausted → AI_QUOTA_EXHAUSTED, not retryable', async () => {
    const { adapter } = setup({ MOCK_GEMINI_SCENARIO: 'daily_quota_exhausted' });
    expect(await errorOf(adapter)).toMatchObject({
      code: 'AI_QUOTA_EXHAUSTED',
      retryable: false,
      httpStatus: 429,
    });
  });

  it.each([
    ['rate_limit_then_success', 'AI_RATE_LIMITED', 429],
    ['unavailable_then_success', 'AI_UNAVAILABLE', 503],
  ])('%s fails attempts 1..MOCK_GEMINI_FAILURES, then succeeds', async (scenario, code, status) => {
    const { adapter } = setup({ MOCK_GEMINI_SCENARIO: scenario });
    for (const attemptNo of [1, 2, 3]) {
      expect(await errorOf(adapter, options(attemptNo))).toMatchObject({
        code,
        httpStatus: status,
      });
    }
    expect(await run(adapter, options(4))).toMatchObject({
      extraction: { documentNumber: 'US-001' },
    });
  });

  it('MOCK_GEMINI_FAILURES changes how many attempts fail', async () => {
    const { adapter } = setup({
      MOCK_GEMINI_SCENARIO: 'unavailable_then_success',
      MOCK_GEMINI_FAILURES: '1',
    });
    expect(await errorOf(adapter, options(1))).toMatchObject({ code: 'AI_UNAVAILABLE' });
    expect(await run(adapter, options(2))).toMatchObject({
      extraction: { documentNumber: 'US-001' },
    });
  });

  it('invalid_response → AI_INVALID_RESPONSE (truncated at MAX_TOKENS), retryable', async () => {
    const { adapter } = setup({ MOCK_GEMINI_SCENARIO: 'invalid_response' });
    expect(await errorOf(adapter)).toMatchObject({
      code: 'AI_INVALID_RESPONSE',
      retryable: true,
      httpStatus: 200,
      detail: 'finish_reason MAX_TOKENS',
    });
  });

  it('placeholder_values → AI_INVALID_RESPONSE from the business rules, without values', async () => {
    const { adapter } = setup({ MOCK_GEMINI_SCENARIO: 'placeholder_values' });
    const error = await errorOf(adapter);
    expect(error).toMatchObject({ code: 'AI_INVALID_RESPONSE', httpStatus: 200 });
    expect(error.detail).toBeDefined();
    expect(error.detail).not.toContain('Your Description');
  });
});

describe('MockGeminiAdapter timing', () => {
  it('answers after MOCK_GEMINI_LATENCY_MS', async () => {
    const { adapter } = setup({ MOCK_GEMINI_LATENCY_MS: '500' });
    let settled = false;
    const pending = adapter.extract(INPUT, options()).finally(() => (settled = true));

    await jest.advanceTimersByTimeAsync(499);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toMatchObject({ extraction: { documentNumber: 'US-001' } });
  });

  it('slow → AI_TIMEOUT when the caller timeout fires', async () => {
    const { adapter } = setup({ MOCK_GEMINI_SCENARIO: 'slow' });
    let settled = false;
    const pending = adapter.extract(INPUT, options(1, 5000)).catch((error: unknown) => {
      settled = true;
      return error;
    });

    await jest.advanceTimersByTimeAsync(4999);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(await pending).toMatchObject({ code: 'AI_TIMEOUT', detail: 'timeout_after_ms=5000' });
  });

  it('slow → AI_TIMEOUT after GEMINI_CALL_TIMEOUT_MS when that is shorter', async () => {
    const { adapter } = setup({ MOCK_GEMINI_SCENARIO: 'slow', GEMINI_CALL_TIMEOUT_MS: '2000' });
    expect(await errorOf(adapter, options(1, 60_000))).toMatchObject({
      code: 'AI_TIMEOUT',
      detail: 'timeout_after_ms=2000',
    });
  });

  it('a latency at or above the timeout ends in AI_TIMEOUT', async () => {
    const { adapter } = setup({ MOCK_GEMINI_LATENCY_MS: '3000' });
    expect(await errorOf(adapter, options(1, 3000))).toMatchObject({ code: 'AI_TIMEOUT' });
  });
});

describe('MockGeminiAdapter startup and logs', () => {
  it('logs the active scenario once, never the document', async () => {
    const { adapter, capture } = setup({ MOCK_GEMINI_SCENARIO: 'rate_limit_then_success' });
    adapter.onApplicationBootstrap();
    await run(adapter);
    expect(capture.lines).toHaveLength(1);
    expect(capture.lines[0]).toMatchObject({
      level: 40, // pino warn
      scenario: 'rate_limit_then_success',
      failures: 3,
      retryDelaySeconds: 13,
    });
    expect(JSON.stringify(capture.lines)).not.toContain('%PDF');
  });
});

describe('mock Gemini responses', () => {
  it.each<[string, unknown, GeminiFixture]>([
    ['SUCCESS_BODY', SUCCESS_BODY, '200-success'],
    ['PLACEHOLDER_VALUES_BODY', PLACEHOLDER_VALUES_BODY, '200-placeholder-values'],
    ['RATE_LIMITED_BODY', RATE_LIMITED_BODY, '429-rate-limited'],
    ['DAILY_QUOTA_BODY', DAILY_QUOTA_BODY, '429-per-day-quota'],
    ['UNAVAILABLE_BODY', UNAVAILABLE_BODY, '503-unavailable'],
  ])('%s is a verbatim copy of %s', (_name, body, fixture) => {
    expect(body).toEqual(geminiFixture(fixture));
  });
});
