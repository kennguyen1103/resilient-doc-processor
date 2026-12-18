import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { Clock } from '../../common/clock';
import { LOGGER, type AppLogger } from '../../common/logging/logger';
import { AppConfig } from '../../config/app-config';
import { ClassifiedAiError } from '../ports/ai-error';
import type {
  DocumentExtractionPort,
  ExtractionInput,
  ExtractionResult,
  ExtractOptions,
} from '../ports/document-extraction.port';
import {
  classifyGeminiHttpError,
  geminiNetworkError,
  geminiTimeoutError,
} from './gemini-error-classifier';
import { buildGenerateContentRequest } from './gemini-request';
import { parseGeminiResponse } from './gemini-response';

interface RawResponse {
  readonly status: number;
  readonly headers: Headers;
  /** Parsed JSON, or the raw text when the body is not JSON. */
  readonly body: unknown;
}

/**
 * Real Gemini adapter (ADR-0001, ADR-0003): one REST call per `extract()`, no retries (the
 * processor schedules them with RetryPolicy), cancelled by an AbortController after the
 * per-call timeout. Rejects only with `ClassifiedAiError`.
 *
 * Never logs the API key, the document or the model's answer.
 */
@Injectable()
export class GeminiAdapter implements DocumentExtractionPort, OnApplicationBootstrap {
  constructor(
    private readonly config: AppConfig,
    private readonly clock: Clock,
    @Inject(LOGGER) private readonly logger: AppLogger,
  ) {}

  async extract(input: ExtractionInput, options: ExtractOptions): Promise<ExtractionResult> {
    const { model, baseUrl, callTimeoutMs } = this.config.gemini;
    const timeoutMs = Math.max(1, Math.min(options.timeoutMs, callTimeoutMs));
    const response = await this.send(
      `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`,
      { method: 'POST', body: JSON.stringify(buildGenerateContentRequest(input)) },
      timeoutMs,
    );
    if (response.status < 200 || response.status >= 300) throw this.classify(response);
    return parseGeminiResponse(response.body);
  }

  /**
   * `GET models/{model}` checks the key and the model in one call (ADR-0001). Throws
   * `AI_CONFIG_ERROR` on 401/403/404, and any other classified error when Gemini is unreachable.
   */
  async verifyModel(): Promise<void> {
    const { model, baseUrl, callTimeoutMs } = this.config.gemini;
    const response = await this.send(
      `${baseUrl}/models/${encodeURIComponent(model)}`,
      { method: 'GET' },
      callTimeoutMs,
    );
    if (response.status < 200 || response.status >= 300) throw this.classify(response);
  }

  /**
   * A wrong key or model would fail every job, so the worker refuses to start (the error makes
   * `app.init()` reject). Other failures (503, network) are transient: log and keep starting;
   * jobs are retried as usual.
   */
  async onApplicationBootstrap(): Promise<void> {
    const model = this.config.gemini.model;
    try {
      await this.verifyModel();
      this.logger.info({ model }, 'gemini model verified');
    } catch (error) {
      if (!(error instanceof ClassifiedAiError)) throw error;
      const fields = { model, code: error.code, httpStatus: error.httpStatus };
      if (error.code === 'AI_CONFIG_ERROR') {
        this.logger.fatal(fields, 'gemini configuration rejected (API key or model); exiting');
        throw error;
      }
      this.logger.warn(fields, 'gemini model check failed; starting anyway');
    }
  }

  private async send(url: string, init: RequestInit, timeoutMs: number): Promise<RawResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        ...init,
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': this.config.gemini.apiKey ?? '',
        },
        signal: controller.signal,
      });
      // Read the body inside the timeout too: a slow body is as bad as a slow status line.
      const text = await response.text();
      return { status: response.status, headers: response.headers, body: parseJson(text) };
    } catch (error) {
      if (controller.signal.aborted) throw geminiTimeoutError(timeoutMs);
      throw geminiNetworkError(error);
    } finally {
      clearTimeout(timer);
    }
  }

  private classify(response: RawResponse): ClassifiedAiError {
    return classifyGeminiHttpError(response, {
      retryDelaySafetyMs: this.config.gemini.retryDelaySafetyMs,
      now: this.clock.now(),
    });
  }
}

function parseJson(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
