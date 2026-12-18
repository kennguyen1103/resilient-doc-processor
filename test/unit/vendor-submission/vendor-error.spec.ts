import {
  ClassifiedVendorError,
  VENDOR_ERROR_CODES,
} from '../../../src/vendor-submission/ports/vendor-error';

describe('ClassifiedVendorError', () => {
  it.each([
    ['VENDOR_UNAVAILABLE', true],
    ['VENDOR_RATE_LIMITED', true],
    ['VENDOR_REJECTED', false],
  ] as const)('%s is retryable: %s', (code, retryable) => {
    expect(new ClassifiedVendorError(code).retryable).toBe(retryable);
  });

  it('uses the code as its message and keeps the safe fields', () => {
    const error = new ClassifiedVendorError('VENDOR_RATE_LIMITED', {
      httpStatus: 429,
      serverDelayMs: 2000,
      detail: 'http_429 RATE_LIMITED',
    });
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      name: 'ClassifiedVendorError',
      message: 'VENDOR_RATE_LIMITED',
      code: 'VENDOR_RATE_LIMITED',
      httpStatus: 429,
      serverDelayMs: 2000,
      detail: 'http_429 RATE_LIMITED',
    });
  });

  it('lists exactly the three vendor codes', () => {
    expect(VENDOR_ERROR_CODES).toEqual([
      'VENDOR_UNAVAILABLE',
      'VENDOR_RATE_LIMITED',
      'VENDOR_REJECTED',
    ]);
  });
});
