import {
  AI_ERROR_CODES,
  ClassifiedAiError,
  type AiErrorCode,
} from '../../../src/ai-extraction/ports/ai-error';

describe('ClassifiedAiError', () => {
  it.each<[AiErrorCode, boolean]>([
    ['AI_RATE_LIMITED', true],
    ['AI_QUOTA_EXHAUSTED', false],
    ['AI_UNAVAILABLE', true],
    ['AI_TIMEOUT', true],
    ['AI_INVALID_RESPONSE', true],
    ['AI_CONFIG_ERROR', false],
    ['AI_REJECTED', false],
    ['AI_DEADLINE_EXCEEDED', false],
  ])('%s retryable=%p (ADR-0001)', (code, retryable) => {
    expect(new ClassifiedAiError(code).retryable).toBe(retryable);
  });

  it('covers every code', () => {
    expect(AI_ERROR_CODES).toHaveLength(8);
  });

  it('uses the code as message and keeps upstream details out of it', () => {
    const cause = new Error('API key not valid: AIza-secret');
    const error = new ClassifiedAiError('AI_RATE_LIMITED', {
      httpStatus: 429,
      serverDelayMs: 14_000,
      cause,
    });
    expect(error).toBeInstanceOf(ClassifiedAiError);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ClassifiedAiError');
    expect(error.message).toBe('AI_RATE_LIMITED');
    expect(error).toMatchObject({
      code: 'AI_RATE_LIMITED',
      httpStatus: 429,
      serverDelayMs: 14_000,
    });
    expect(error.cause).toBe(cause);
  });
});
