import type { Clock } from '../../../src/common/clock';
import { VendorHttpAdapter } from '../../../src/vendor-submission/adapters/vendor-http.adapter';
import { PAYLOAD_VERSION } from '../../../src/vendor-submission/adapters/vendor-payload.mapper';
import { ClassifiedVendorError } from '../../../src/vendor-submission/ports/vendor-error';
import { testConfig } from '../../support/test-config';
import { sampleExtraction } from '../../support/vendor-fixtures';

const NOW = new Date('2026-12-17T10:00:00.000Z');
const clock: Clock = { now: () => NOW };
const PAYLOAD = { documentNumber: 'INV-1' };
const OPTIONS = { timeoutMs: 5000 };

const adapter = new VendorHttpAdapter(
  testConfig({ VENDOR_BASE_URL: 'https://vendor.test/' }),
  clock,
);

function respond(status: number, body?: unknown, headers: Record<string, string> = {}) {
  const text = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
  return jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(text, { status, headers }));
}

async function rejection(promise: Promise<unknown>): Promise<ClassifiedVendorError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ClassifiedVendorError) return error;
    throw error;
  }
  throw new Error('expected a ClassifiedVendorError');
}

afterEach(() => jest.restoreAllMocks());

describe('VendorHttpAdapter', () => {
  it('prepares the mapped payload with its version', () => {
    const prepared = adapter.preparePayload(sampleExtraction());
    expect(prepared.payloadVersion).toBe(PAYLOAD_VERSION);
    expect(prepared.payload).toMatchObject({ documentNumber: 'INV-2026-0042' });
  });

  it('posts the payload with the Idempotency-Key to the submissions URL', async () => {
    const fetchMock = respond(201, { vendorReference: 'VND-1' });
    await expect(adapter.submit('job-1', PAYLOAD, OPTIONS)).resolves.toEqual({
      vendorReference: 'VND-1',
      httpStatus: 201,
      duplicate: false,
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://vendor.test/vendor/v1/submissions');
    expect(init).toMatchObject({
      method: 'POST',
      body: JSON.stringify(PAYLOAD),
      headers: { 'content-type': 'application/json', 'idempotency-key': 'job-1' },
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([408, 500, 502, 504])(
    '%s → VENDOR_UNAVAILABLE without a server delay',
    async (status) => {
      respond(status, { error: { code: 'UPSTREAM', message: 'db host 10.0.0.7 down' } });
      const error = await rejection(adapter.submit('job-1', PAYLOAD, OPTIONS));
      expect(error).toMatchObject({
        code: 'VENDOR_UNAVAILABLE',
        retryable: true,
        httpStatus: status,
      });
      expect(error.serverDelayMs).toBeUndefined();
      expect(error.detail).toBe(`http_${status} UPSTREAM`);
    },
  );

  it('reads an HTTP-date Retry-After on 503 with the clock', async () => {
    respond(503, undefined, { 'retry-after': 'Thu, 17 Dec 2026 10:00:30 GMT' });
    const error = await rejection(adapter.submit('job-1', PAYLOAD, OPTIONS));
    expect(error).toMatchObject({ code: 'VENDOR_UNAVAILABLE', serverDelayMs: 30_000 });
  });

  it('ignores Retry-After on statuses that are not 429 or 503', async () => {
    respond(500, undefined, { 'retry-after': '10' });
    const error = await rejection(adapter.submit('job-1', PAYLOAD, OPTIONS));
    expect(error.serverDelayMs).toBeUndefined();
  });

  it('treats a 2xx without a reference as an unknown outcome (retryable)', async () => {
    respond(200, { ok: true });
    const error = await rejection(adapter.submit('job-1', PAYLOAD, OPTIONS));
    expect(error).toMatchObject({
      code: 'VENDOR_UNAVAILABLE',
      httpStatus: 200,
      detail: 'http_200 missing_reference',
    });
  });

  it('handles a non-JSON body and never copies vendor text into the error', async () => {
    respond(400, '<html>Bad request for INV-2026-0042</html>');
    const error = await rejection(adapter.submit('job-1', PAYLOAD, OPTIONS));
    expect(error).toMatchObject({ code: 'VENDOR_REJECTED', retryable: false, detail: 'http_400' });
    expect(JSON.stringify({ ...error, message: error.message })).not.toContain('INV-');
  });

  it('drops a vendor error code that is not enum-like', async () => {
    respond(422, { error: { code: 'payload for INV-1 is wrong' } });
    const error = await rejection(adapter.submit('job-1', PAYLOAD, OPTIONS));
    expect(error.detail).toBe('http_422');
  });

  it('maps a connection failure to VENDOR_UNAVAILABLE with the errno only', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }));
    const error = await rejection(adapter.submit('job-1', PAYLOAD, OPTIONS));
    expect(error).toMatchObject({ code: 'VENDOR_UNAVAILABLE', detail: 'network ENOTFOUND' });
    expect(error.httpStatus).toBeUndefined();
  });
});
