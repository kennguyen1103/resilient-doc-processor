import { createMockVendorServer } from '../../../mock-vendor/src/mock-vendor';
import type { Clock } from '../../../src/common/clock';
import { VendorHttpAdapter } from '../../../src/vendor-submission/adapters/vendor-http.adapter';
import { ClassifiedVendorError } from '../../../src/vendor-submission/ports/vendor-error';
import type { VendorPayload } from '../../../src/vendor-submission/ports/vendor.port';
import { testConfig } from '../../support/test-config';
import { sampleExtraction } from '../../support/vendor-fixtures';

/**
 * VendorHttpAdapter against the real mock vendor (T15) started in-process on a random port.
 * No MySQL or Redis needed.
 */
const JOB_ID = '6f1c2b8e-3d4a-4c5b-9e7f-0a1b2c3d4e5f';
const clock: Clock = { now: () => new Date('2026-12-17T10:00:00.000Z') };
const OPTIONS = { timeoutMs: 2000 };

type MockVendor = ReturnType<typeof createMockVendorServer>;

let vendor: MockVendor;
let adapter: VendorHttpAdapter;
let payload: VendorPayload;

async function start(settings: Parameters<typeof createMockVendorServer>[0] = {}) {
  vendor = createMockVendorServer(settings);
  const { baseUrl } = await vendor.listen();
  adapter = new VendorHttpAdapter(testConfig({ VENDOR_BASE_URL: baseUrl }), clock);
  payload = adapter.preparePayload(sampleExtraction()).payload;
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

afterEach(async () => {
  await vendor.close();
});

describe('VendorHttpAdapter with the mock vendor', () => {
  it('ok: 201 creates one record under the idempotency key', async () => {
    await start({ scenario: 'ok' });
    const result = await adapter.submit(JOB_ID, payload, OPTIONS);

    expect(result).toEqual({
      vendorReference: expect.stringMatching(/^VND-\d{6}$/),
      httpStatus: 201,
      duplicate: false,
    });
    const { records } = vendor.state();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      idempotencyKey: JOB_ID,
      vendorReference: result.vendorReference,
      payload,
    });
  });

  it('409: a resend with the same key and payload returns the original reference', async () => {
    await start({ scenario: 'ok' });
    const first = await adapter.submit(JOB_ID, payload, OPTIONS);
    const again = adapter.preparePayload(sampleExtraction()).payload;
    const second = await adapter.submit(JOB_ID, again, OPTIONS);

    expect(second).toEqual({
      vendorReference: first.vendorReference,
      httpStatus: 409,
      duplicate: true,
    });
    expect(vendor.state().records).toHaveLength(1);
  });

  it('422: the same key with a different payload is rejected, not retried', async () => {
    await start({ scenario: 'ok' });
    await adapter.submit(JOB_ID, payload, OPTIONS);
    const changed = adapter.preparePayload(sampleExtraction({ documentNumber: 'INV-OTHER' }));

    const error = await rejection(adapter.submit(JOB_ID, changed.payload, OPTIONS));
    expect(error).toMatchObject({
      code: 'VENDOR_REJECTED',
      retryable: false,
      httpStatus: 422,
      detail: 'http_422 IDEMPOTENCY_KEY_REUSED',
    });
    expect(vendor.state().records).toHaveLength(1);
  });

  it('400 (reject scenario): VENDOR_REJECTED', async () => {
    await start({ scenario: 'reject' });
    const error = await rejection(adapter.submit(JOB_ID, payload, OPTIONS));
    expect(error).toMatchObject({
      code: 'VENDOR_REJECTED',
      retryable: false,
      httpStatus: 400,
      detail: 'http_400 PAYLOAD_REJECTED',
    });
  });

  it('5xx: 503 is VENDOR_UNAVAILABLE, retryable, and creates no record', async () => {
    await start({ scenario: '5xx_always' });
    const error = await rejection(adapter.submit(JOB_ID, payload, OPTIONS));
    expect(error).toMatchObject({
      code: 'VENDOR_UNAVAILABLE',
      retryable: true,
      httpStatus: 503,
      detail: 'http_503 SERVICE_UNAVAILABLE',
    });
    expect(error.serverDelayMs).toBeUndefined();
    expect(vendor.state().records).toHaveLength(0);
  });

  it('429 with Retry-After: VENDOR_RATE_LIMITED with the server delay, then success', async () => {
    await start({ scenario: 'rate_limit_then_ok', failures: 1, retryAfterSeconds: 7 });
    const error = await rejection(adapter.submit(JOB_ID, payload, OPTIONS));
    expect(error).toMatchObject({
      code: 'VENDOR_RATE_LIMITED',
      retryable: true,
      httpStatus: 429,
      serverDelayMs: 7000,
    });

    await expect(adapter.submit(JOB_ID, payload, OPTIONS)).resolves.toMatchObject({
      httpStatus: 201,
      duplicate: false,
    });
  });

  it('timeout: unknown outcome is retryable; the resend gets 409 and no duplicate record', async () => {
    await start({ scenario: 'accept_then_timeout' });
    const error = await rejection(adapter.submit(JOB_ID, payload, { timeoutMs: 200 }));
    expect(error).toMatchObject({
      code: 'VENDOR_UNAVAILABLE',
      retryable: true,
      detail: 'timeout_after_ms=200',
    });
    expect(error.httpStatus).toBeUndefined();
    expect(vendor.state().records).toHaveLength(1);

    const resend = await adapter.submit(JOB_ID, payload, OPTIONS);
    expect(resend).toMatchObject({ httpStatus: 409, duplicate: true });
    expect(resend.vendorReference).toBe(vendor.state().records[0].vendorReference);
    expect(vendor.state().records).toHaveLength(1);
  });

  it('server stopped: connection error is VENDOR_UNAVAILABLE', async () => {
    await start({ scenario: 'ok' });
    await vendor.close();

    const error = await rejection(adapter.submit(JOB_ID, payload, OPTIONS));
    expect(error).toMatchObject({ code: 'VENDOR_UNAVAILABLE', retryable: true });
    expect(error.detail).toMatch(/^network( ECONNREFUSED)?$/);
    expect(error.httpStatus).toBeUndefined();
  });
});
