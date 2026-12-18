import { GeminiAdapter } from '../../../src/ai-extraction/adapters/gemini.adapter';
import { ClassifiedAiError } from '../../../src/ai-extraction/ports/ai-error';
import type { ExtractOptions } from '../../../src/ai-extraction/ports/document-extraction.port';
import type { Clock } from '../../../src/common/clock';
import { createCapturingLogger } from '../../support/log-capture';
import {
  geminiFixtureStatus,
  geminiResponse,
  type GeminiFixture,
} from '../../support/gemini-fixtures';
import { testConfig } from '../../support/test-config';

const API_KEY = 'AIza-test-secret-key';
const NOW = new Date('2026-12-17T10:00:00.000Z');
const clock: Clock = { now: () => NOW };
const INPUT = { content: Buffer.from('%PDF-1.7 fake'), mimeType: 'application/pdf' };
const OPTIONS: ExtractOptions = { timeoutMs: 60_000, context: { jobId: 'job-1', attemptNo: 1 } };

function setup(env: NodeJS.ProcessEnv = {}) {
  const config = testConfig({
    GEMINI_MODE: 'real',
    GEMINI_API_KEY: API_KEY,
    GEMINI_BASE_URL: 'https://gemini.test/v1beta/',
    ...env,
  });
  const capture = createCapturingLogger('worker');
  const adapter = new GeminiAdapter(config, clock, capture.logger);
  return { adapter, capture };
}

const respondWith = geminiResponse;

async function rejection(promise: Promise<unknown>): Promise<ClassifiedAiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ClassifiedAiError) return error;
    throw error;
  }
  throw new Error('expected a ClassifiedAiError');
}

/** A fetch that never answers until its signal is aborted, like a hung Gemini call. */
function hangingFetch(): typeof fetch {
  return (_url, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('This operation was aborted', 'AbortError')),
      );
    });
}

let fetchMock: jest.SpyInstance;

beforeEach(() => {
  fetchMock = jest.spyOn(globalThis, 'fetch');
});

afterEach(() => {
  fetchMock.mockRestore();
});

describe('GeminiAdapter.extract', () => {
  it('posts the document to generateContent and returns the validated extraction', async () => {
    fetchMock.mockResolvedValue(respondWith('200-success'));
    const { adapter } = setup();

    const result = await adapter.extract(INPUT, OPTIONS);

    expect(result.extraction.documentNumber).toBe('US-001');
    expect(result.meta.modelVersion).toBe('gemini-3.8-flash');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://gemini.test/v1beta/models/gemini-3.8-flash:generateContent');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'x-goog-api-key': API_KEY });
    expect(init.signal).toBeInstanceOf(AbortSignal);

    const body = JSON.parse(init.body as string);
    expect(body.contents[0].parts[0]).toEqual({
      inline_data: {
        mime_type: 'application/pdf',
        data: INPUT.content.toString('base64'),
      },
    });
    expect(body.contents[0].parts[1].text).toEqual(expect.any(String));
    expect(body.generationConfig).toMatchObject({
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: { type: 'OBJECT' },
    });
    expect(body.generationConfig.responseSchema.required).toEqual(
      expect.arrayContaining(['documentNumber', 'totalAmount', 'items']),
    );
  });

  it.each<[GeminiFixture, string, number | undefined]>([
    ['429-rate-limited', 'AI_RATE_LIMITED', 14_000],
    ['429-per-day-quota', 'AI_QUOTA_EXHAUSTED', undefined],
    ['503-unavailable', 'AI_UNAVAILABLE', undefined],
    ['404-model-not-found', 'AI_CONFIG_ERROR', undefined],
    ['401-unauthenticated', 'AI_CONFIG_ERROR', undefined],
    ['400-invalid-argument', 'AI_REJECTED', undefined],
    ['200-placeholder-values', 'AI_INVALID_RESPONSE', undefined],
    ['200-success-no-tax', 'AI_INVALID_RESPONSE', undefined],
  ])('%s -> %s', async (name, code, serverDelayMs) => {
    fetchMock.mockResolvedValue(respondWith(name));
    const error = await rejection(setup().adapter.extract(INPUT, OPTIONS));
    expect(error).toMatchObject({ code, httpStatus: geminiFixtureStatus(name) });
    expect(error.serverDelayMs).toBe(serverDelayMs);
    expect(fetchMock).toHaveBeenCalledTimes(1); // no client-side retry
  });

  it('uses the Retry-After header when present', async () => {
    fetchMock.mockResolvedValue(respondWith('429-rate-limited', { 'retry-after': '20' }));
    const error = await rejection(setup().adapter.extract(INPUT, OPTIONS));
    expect(error.serverDelayMs).toBe(20_000);
  });

  it('classifies a non-JSON error body by status', async () => {
    fetchMock.mockResolvedValue(new Response('<html>502</html>', { status: 502 }));
    const error = await rejection(setup().adapter.extract(INPUT, OPTIONS));
    expect(error).toMatchObject({ code: 'AI_UNAVAILABLE', httpStatus: 502 });
  });

  it('classifies a 200 with a non-JSON body as an invalid response', async () => {
    fetchMock.mockResolvedValue(new Response('not json', { status: 200 }));
    const error = await rejection(setup().adapter.extract(INPUT, OPTIONS));
    expect(error).toMatchObject({ code: 'AI_INVALID_RESPONSE', detail: 'envelope_malformed' });
  });

  it('maps a network failure to AI_UNAVAILABLE', async () => {
    fetchMock.mockRejectedValue(
      new TypeError('fetch failed', {
        cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }),
      }),
    );
    const error = await rejection(setup().adapter.extract(INPUT, OPTIONS));
    expect(error).toMatchObject({ code: 'AI_UNAVAILABLE', detail: 'network ECONNRESET' });
  });

  it('cancels the call after GEMINI_CALL_TIMEOUT_MS -> AI_TIMEOUT', async () => {
    fetchMock.mockImplementation(hangingFetch());
    const { adapter } = setup({ GEMINI_CALL_TIMEOUT_MS: '20' });
    const error = await rejection(adapter.extract(INPUT, OPTIONS));
    expect(error).toMatchObject({ code: 'AI_TIMEOUT', detail: 'timeout_after_ms=20' });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.signal?.aborted).toBe(true);
  });

  it('never waits longer than the time the caller has left', async () => {
    fetchMock.mockImplementation(hangingFetch());
    const { adapter } = setup({ GEMINI_CALL_TIMEOUT_MS: '60000' });
    const error = await rejection(adapter.extract(INPUT, { ...OPTIONS, timeoutMs: 20 }));
    expect(error).toMatchObject({ code: 'AI_TIMEOUT', detail: 'timeout_after_ms=20' });
  });

  it('keeps the API key and upstream text out of errors', async () => {
    fetchMock.mockResolvedValue(respondWith('401-unauthenticated'));
    const error = await rejection(setup().adapter.extract(INPUT, OPTIONS));
    const serialized = JSON.stringify({ ...error, message: error.message, stack: error.stack });
    expect(serialized).not.toContain(API_KEY);
    expect(serialized).not.toContain('API key not valid');
  });
});

describe('GeminiAdapter startup check', () => {
  it('calls GET models/{model} and starts when it answers 200', async () => {
    fetchMock.mockResolvedValue(respondWith('200-model-get'));
    const { adapter, capture } = setup();

    await expect(adapter.onApplicationBootstrap()).resolves.toBeUndefined();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://gemini.test/v1beta/models/gemini-3.8-flash');
    expect(init.method).toBe('GET');
    expect(init.headers).toMatchObject({ 'x-goog-api-key': API_KEY });
    expect(capture.lines).toContainEqual(
      expect.objectContaining({ msg: 'gemini model verified', model: 'gemini-3.8-flash' }),
    );
  });

  it.each<GeminiFixture>(['401-unauthenticated', '404-model-not-found'])(
    'refuses to start on %s and logs AI_CONFIG_ERROR without the key',
    async (name) => {
      fetchMock.mockResolvedValue(respondWith(name));
      const { adapter, capture } = setup();

      const error = await rejection(adapter.onApplicationBootstrap());

      expect(error.code).toBe('AI_CONFIG_ERROR');
      expect(capture.lines).toContainEqual(
        expect.objectContaining({
          level: 60,
          code: 'AI_CONFIG_ERROR',
          httpStatus: geminiFixtureStatus(name),
        }),
      );
      expect(capture.raw()).not.toContain(API_KEY);
      expect(capture.raw()).not.toContain('not valid');
      expect(capture.raw()).not.toContain('is not found');
    },
  );

  it('refuses to start on 403', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED' } }), {
        status: 403,
      }),
    );
    const error = await rejection(setup().adapter.onApplicationBootstrap());
    expect(error.code).toBe('AI_CONFIG_ERROR');
  });

  it('starts anyway, with a warning, when Gemini is temporarily unavailable', async () => {
    fetchMock.mockResolvedValue(respondWith('503-unavailable'));
    const { adapter, capture } = setup();

    await expect(adapter.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(capture.lines).toContainEqual(
      expect.objectContaining({ level: 40, code: 'AI_UNAVAILABLE', httpStatus: 503 }),
    );
  });
});
