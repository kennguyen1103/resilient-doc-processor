import { parseGeminiResponse } from '../../../src/ai-extraction/adapters/gemini-response';
import { ClassifiedAiError, type AiErrorCode } from '../../../src/ai-extraction/ports/ai-error';
import { geminiFixture } from '../../support/gemini-fixtures';

type Body = Record<string, unknown>;

function candidate(body: Body): Body {
  return (body.candidates as Body[])[0];
}

function withParts(parts: Body[], finishReason = 'STOP'): Body {
  const body = geminiFixture('200-success');
  const first = candidate(body);
  first.content = { role: 'model', parts };
  first.finishReason = finishReason;
  return body;
}

function failure(body: unknown): ClassifiedAiError {
  try {
    parseGeminiResponse(body);
  } catch (error) {
    if (error instanceof ClassifiedAiError) return error;
    throw error;
  }
  throw new Error('expected parseGeminiResponse to throw');
}

const VALID_JSON = (candidate(geminiFixture('200-success')).content as { parts: Body[] }).parts[0]
  .text as string;

describe('parseGeminiResponse', () => {
  it('returns the extraction and traceability meta for the success response', () => {
    const result = parseGeminiResponse(geminiFixture('200-success'));
    expect(result.extraction).toMatchObject({
      documentType: 'invoice',
      documentNumber: 'US-001',
      documentDate: '2019-02-11',
      totalAmount: 154.06,
      taxAmount: 9.06,
      currency: 'USD',
    });
    expect(result.extraction.items).toHaveLength(3);
    expect(result.meta).toEqual({
      modelVersion: 'gemini-3.8-flash',
      responseId: 'Uo0ja-GjL6G74t4PlMKS4AY',
      promptTokens: 1130,
      outputTokens: 133,
      thoughtsTokens: 432,
    });
  });

  it('refuses the captured taxed invoice without taxAmount (items do not reach the total)', () => {
    const error = failure(geminiFixture('200-success-no-tax'));
    expect(error).toMatchObject({
      code: 'AI_INVALID_RESPONSE',
      detail: 'items: ITEMS_SUM_MISMATCH',
    });
  });

  it('accepts null for optional fields, as the prompt asks', () => {
    const json = JSON.parse(VALID_JSON);
    json.taxAmount = null;
    json.totalAmount = 145;
    json.items = json.items.map((item: Body) => ({ ...item, quantity: null, unitPrice: null }));
    const result = parseGeminiResponse(withParts([{ text: JSON.stringify(json) }]));
    expect(result.extraction.taxAmount).toBeUndefined();
    expect(result.extraction.items[0]).toEqual({
      description: 'Front and rear brake cables',
      amount: 100,
    });
  });

  it('refuses null in a required field', () => {
    const json = { ...JSON.parse(VALID_JSON), documentNumber: null };
    const error = failure(withParts([{ text: JSON.stringify(json) }]));
    expect(error.code).toBe('AI_INVALID_RESPONSE');
    expect(error.detail).toMatch(/^documentNumber: SCHEMA_/);
  });

  it('sets missing meta fields to null', () => {
    const body = geminiFixture('200-success');
    delete body.usageMetadata;
    delete body.responseId;
    delete body.modelVersion;
    expect(parseGeminiResponse(body).meta).toEqual({
      modelVersion: null,
      responseId: null,
      promptTokens: null,
      outputTokens: null,
      thoughtsTokens: null,
    });
  });

  it('rejects schema-valid placeholder values with field paths only', () => {
    const error = failure(geminiFixture('200-placeholder-values'));
    expect(error).toMatchObject({ code: 'AI_INVALID_RESPONSE', retryable: true, httpStatus: 200 });
    expect(error.detail).toBe(
      [
        'totalAmount: TOTAL_NOT_POSITIVE',
        ...[0, 1, 2, 3, 4, 5].map((i) => `items[${i}].description: PLACEHOLDER_TEXT`),
      ].join('; '),
    );
    expect(error.detail).not.toContain('Your Description');
  });

  it('joins text parts only, skipping thought parts and thoughtSignature-only parts', () => {
    const half = Math.floor(VALID_JSON.length / 2);
    const body = withParts([
      { text: 'Let me think about the totals first.', thought: true },
      { thoughtSignature: 'CiQB0e2K==' },
      { text: VALID_JSON.slice(0, half) },
      { text: VALID_JSON.slice(half), thoughtSignature: 'CiQB0e2L==' },
    ]);
    expect(parseGeminiResponse(body).extraction.documentNumber).toBe('US-001');
  });

  it.each<[string, AiErrorCode, boolean]>([
    ['MAX_TOKENS', 'AI_INVALID_RESPONSE', true],
    ['SAFETY', 'AI_REJECTED', false],
    ['RECITATION', 'AI_REJECTED', false],
    ['PROHIBITED_CONTENT', 'AI_REJECTED', false],
    ['BLOCKLIST', 'AI_REJECTED', false],
    ['SPII', 'AI_REJECTED', false],
    ['OTHER', 'AI_REJECTED', false],
  ])('finishReason %s -> %s', (finishReason, code, retryable) => {
    const error = failure(withParts([{ text: VALID_JSON }], finishReason));
    expect(error).toMatchObject({ code, retryable, detail: `finish_reason ${finishReason}` });
  });

  it('treats a missing finishReason as an invalid response', () => {
    const body = geminiFixture('200-success');
    delete candidate(body).finishReason;
    expect(failure(body)).toMatchObject({
      code: 'AI_INVALID_RESPONSE',
      detail: 'finish_reason MISSING',
    });
  });

  it('rejects a blocked prompt', () => {
    const body = { promptFeedback: { blockReason: 'SAFETY' }, modelVersion: 'gemini-3.8-flash' };
    expect(failure(body)).toMatchObject({ code: 'AI_REJECTED', detail: 'prompt_blocked SAFETY' });
  });

  it.each<[string, unknown, string]>([
    ['no candidates', { candidates: [] }, 'no_candidates'],
    ['no parts', withParts([]), 'empty_text'],
    ['whitespace text', withParts([{ text: '  \n' }]), 'empty_text'],
    ['only thoughts', withParts([{ text: VALID_JSON, thought: true }]), 'empty_text'],
    ['text that is not JSON', withParts([{ text: 'Sure! Here is the data:' }]), 'json_invalid'],
    ['a body that is not an object', 'upstream text', 'envelope_malformed'],
    ['a malformed envelope', { candidates: 'nope' }, 'envelope_malformed'],
  ])('%s -> AI_INVALID_RESPONSE', (_case, body, detail) => {
    expect(failure(body)).toMatchObject({ code: 'AI_INVALID_RESPONSE', retryable: true, detail });
  });

  it('reports schema mismatches by path without values', () => {
    const json = JSON.stringify({ ...JSON.parse(VALID_JSON), currency: 'dollars' });
    const error = failure(withParts([{ text: json }]));
    expect(error).toMatchObject({ code: 'AI_INVALID_RESPONSE' });
    expect(error.detail).toMatch(/^currency: SCHEMA_/);
    expect(error.detail).not.toContain('dollars');
  });

  it('keeps model text out of the error for unknown finish reasons', () => {
    const error = failure(withParts([{ text: VALID_JSON }], 'model said: secret'));
    expect(error.detail).toBe('finish_reason UNKNOWN');
  });
});
