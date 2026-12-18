import { runWithCorrelationId } from '../../../src/common/correlation/correlation-context';
import { REDACTED } from '../../../src/common/logging/logger';
import { createCapturingLogger } from '../../support/log-capture';

describe('logger', () => {
  it('redacts GEMINI_API_KEY, authorization and x-goog-api-key wherever they appear', () => {
    const capture = createCapturingLogger();
    capture.logger.info({
      GEMINI_API_KEY: 'secret-1',
      authorization: 'Bearer secret-2',
      'x-goog-api-key': 'secret-3',
      env: { GEMINI_API_KEY: 'secret-4' },
      headers: { authorization: 'Bearer secret-5', 'x-goog-api-key': 'secret-6' },
      req: { headers: { authorization: 'Bearer secret-7', 'x-goog-api-key': 'secret-8' } },
      config: { apiKey: 'secret-9' },
    });

    expect(capture.raw()).not.toMatch(/secret-\d/);
    const [line] = capture.lines;
    expect(line.GEMINI_API_KEY).toBe(REDACTED);
    expect(line.headers).toEqual({ authorization: REDACTED, 'x-goog-api-key': REDACTED });
    expect(line.req).toEqual({ headers: { authorization: REDACTED, 'x-goog-api-key': REDACTED } });
  });

  it('adds the correlation ID inside a correlation context only', () => {
    const capture = createCapturingLogger('worker');
    capture.logger.info('outside');
    runWithCorrelationId('corr-1', () => capture.logger.info('inside'));

    const [outside, inside] = capture.lines;
    expect(outside).not.toHaveProperty('correlationId');
    expect(inside).toMatchObject({ correlationId: 'corr-1', service: 'worker', msg: 'inside' });
  });
});
