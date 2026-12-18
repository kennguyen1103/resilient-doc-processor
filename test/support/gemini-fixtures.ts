import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** See test/fixtures/gemini/README.md for which files are captured, derived or synthetic. */
export type GeminiFixture =
  | '200-success'
  | '200-success-no-tax'
  | '200-placeholder-values'
  | '200-model-get'
  | '429-rate-limited'
  | '429-per-day-quota'
  | '503-unavailable'
  | '404-model-not-found'
  | '401-unauthenticated'
  | '400-invalid-argument';

export interface GeminiCapture {
  readonly status: number;
  readonly headers: Record<string, string>;
  /** Raw (decoded) response body. */
  readonly text: string;
}

const DIR = join(__dirname, '..', 'fixtures', 'gemini');

/** Headers describing the wire encoding; the recorded text is already decoded. */
const WIRE_HEADERS = new Set(['content-encoding', 'transfer-encoding', 'content-length']);

export function geminiCapture(name: GeminiFixture): GeminiCapture {
  return JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')) as GeminiCapture;
}

/** The parsed response body; a fresh copy each call, so tests may mutate it. */
export function geminiFixture(name: GeminiFixture): Record<string, unknown> {
  return JSON.parse(geminiCapture(name).text) as Record<string, unknown>;
}

export function geminiFixtureStatus(name: GeminiFixture): number {
  return geminiCapture(name).status;
}

/** The recorded response headers, as a `Headers` object, plus any extra ones. */
export function geminiHeaders(name: GeminiFixture, extra: Record<string, string> = {}): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries({ ...geminiCapture(name).headers, ...extra })) {
    if (!WIRE_HEADERS.has(key.toLowerCase())) headers.set(key, value);
  }
  return headers;
}

/** A fetch `Response` replaying the capture. */
export function geminiResponse(name: GeminiFixture, extra: Record<string, string> = {}): Response {
  const { status, text } = geminiCapture(name);
  return new Response(text, { status, headers: geminiHeaders(name, extra) });
}
