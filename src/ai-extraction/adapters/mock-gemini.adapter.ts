import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { Clock } from '../../common/clock';
import { LOGGER, type AppLogger } from '../../common/logging/logger';
import { AppConfig, type MockGeminiScenario } from '../../config/app-config';
import type {
  DocumentExtractionPort,
  ExtractionInput,
  ExtractionResult,
  ExtractOptions,
} from '../ports/document-extraction.port';
import { geminiTimeoutError } from './gemini-error-classifier';
import {
  geminiCallTimeoutMs,
  interpretGeminiResponse,
  type GeminiRawResponse,
} from './gemini-response';
import {
  DAILY_QUOTA_BODY,
  mockHeaders,
  PLACEHOLDER_VALUES_BODY,
  rateLimitedBody,
  SUCCESS_BODY,
  truncatedBody,
  UNAVAILABLE_BODY,
} from './mock-gemini-responses';

/**
 * Simulated Gemini for GEMINI_MODE=mock (ADR-0003); refused when NODE_ENV=production.
 *
 * Simulated failures look like real ones: each call produces the HTTP status and body Gemini
 * sent (copies of live captures) and runs them through the same classifier and response parser
 * as `GeminiAdapter`. A call that would outlast the per-call timeout ends with the same
 * `AI_TIMEOUT` as the real AbortController.
 *
 * Stateless: "fail N times then succeed" uses the attempt number stored in MySQL, so it behaves
 * the same with several workers and after a restart. Never reads or logs the document.
 */
@Injectable()
export class MockGeminiAdapter implements DocumentExtractionPort, OnApplicationBootstrap {
  constructor(
    private readonly config: AppConfig,
    private readonly clock: Clock,
    @Inject(LOGGER) private readonly logger: AppLogger,
  ) {}

  async extract(_input: ExtractionInput, options: ExtractOptions): Promise<ExtractionResult> {
    const { mock, callTimeoutMs, retryDelaySafetyMs } = this.config.gemini;
    const { scenario } = mock;
    const timeoutMs = geminiCallTimeoutMs(callTimeoutMs, options);

    // `slow` never answers; any answer slower than the timeout is cancelled like a real call.
    if (scenario === 'slow' || mock.latencyMs >= timeoutMs) {
      await sleep(timeoutMs);
      throw geminiTimeoutError(timeoutMs);
    }
    await sleep(mock.latencyMs);

    const response = responseFor(scenario, options.context.attemptNo, mock);
    return interpretGeminiResponse(response, { retryDelaySafetyMs, now: this.clock.now() });
  }

  onApplicationBootstrap(): void {
    const { scenario, failures, retryDelaySeconds, latencyMs } = this.config.gemini.mock;
    this.logger.warn(
      { scenario, failures, retryDelaySeconds, latencyMs },
      'gemini mock adapter active; no real Gemini calls',
    );
  }
}

function responseFor(
  scenario: Exclude<MockGeminiScenario, 'slow'>,
  attemptNo: number,
  mock: { readonly failures: number; readonly retryDelaySeconds: number },
): GeminiRawResponse {
  const failing = attemptNo <= mock.failures;
  switch (scenario) {
    case 'success':
      return raw(200, SUCCESS_BODY);
    case 'rate_limit_then_success':
      return failing ? raw(429, rateLimitedBody(mock.retryDelaySeconds)) : raw(200, SUCCESS_BODY);
    case 'rate_limit_always':
      return raw(429, rateLimitedBody(mock.retryDelaySeconds));
    case 'daily_quota_exhausted':
      return raw(429, DAILY_QUOTA_BODY);
    case 'unavailable_then_success':
      return failing ? raw(503, UNAVAILABLE_BODY) : raw(200, SUCCESS_BODY);
    case 'invalid_response':
      return raw(200, truncatedBody());
    case 'placeholder_values':
      return raw(200, PLACEHOLDER_VALUES_BODY);
  }
}

/** A fresh copy of the body each call, as if it had just been parsed from the wire. */
function raw(status: number, body: unknown): GeminiRawResponse {
  return { status, headers: mockHeaders(), body: structuredClone(body) };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
