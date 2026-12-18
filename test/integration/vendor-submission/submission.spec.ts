import { setTimeout as sleep } from 'node:timers/promises';
import type { MockVendorSettings } from '../../../mock-vendor/src/mock-vendor';
import { SAFE_MESSAGES } from '../../../src/common/errors/safe-messages';
import type { JobAttempt } from '../../../src/document-jobs/entities/job-attempt.entity';
import { VendorSubmission } from '../../../src/vendor-submission/entities/vendor-submission.entity';
import { startWorker, type TestWorker } from '../../support/integration-worker';

/**
 * Submission processor (T17) on real MySQL and Redis, mock Gemini (`success`) and the mock vendor
 * in-process. Each job goes upload → extraction → submission; delays and the vendor timeout are
 * shortened via env.
 */
describe('submission processor (integration)', () => {
  let worker: TestWorker | undefined;

  afterEach(async () => {
    await worker?.close();
    worker = undefined;
  });

  const run = async (
    vendor: Partial<MockVendorSettings>,
    env: NodeJS.ProcessEnv = {},
  ): Promise<TestWorker> => {
    worker = await startWorker(
      {
        MOCK_GEMINI_SCENARIO: 'success',
        RETRY_BASE_DELAY_MS: '50',
        RETRY_SERVER_DELAY_JITTER_MS: '0',
        VENDOR_TIMEOUT_MS: '300',
        ...env,
      },
      { vendor },
    );
    return worker;
  };

  const rowsOf = (w: TestWorker, jobId: string): Promise<VendorSubmission[]> =>
    w.db.getRepository(VendorSubmission).find({ where: { jobId }, order: { attemptNo: 'ASC' } });

  const attemptsOf = (w: TestWorker, jobId: string): Promise<JobAttempt[]> =>
    w.db
      .getRepository<JobAttempt>('JobAttempt')
      .find({ where: { jobId }, order: { stage: 'ASC', attemptNo: 'ASC' } });

  const geminiCalls = async (w: TestWorker, jobId: string): Promise<number> =>
    (await attemptsOf(w, jobId)).filter((a) => a.stage === 'EXTRACTION').length;

  it('5xx_then_ok → COMPLETED, one vendor record, every send recorded', async () => {
    const w = await run({ scenario: '5xx_then_ok', failures: 2 });
    const jobId = await w.seedJob();

    const job = await w.waitForStatus(jobId, ['COMPLETED', 'FAILED']);
    const { records } = w.vendor.state();
    expect(records).toHaveLength(1);
    expect(job).toMatchObject({
      status: 'COMPLETED',
      vendorReference: records[0].vendorReference,
      attemptCount: 3,
      nextRetryAt: null,
      errorCode: null,
    });

    const rows = await rowsOf(w, jobId);
    expect(rows.map((r) => [r.attemptNo, r.status, r.httpStatus])).toEqual([
      [1, 'SENDING', 503],
      [2, 'SENDING', 503],
      [3, 'CONFIRMED', 201],
    ]);
    for (const row of rows) {
      expect(row).toMatchObject({
        idempotencyKey: jobId,
        payloadHash: records[0].payloadHash,
        payloadVersion: 'v1',
      });
      expect(row.payload).toEqual(records[0].payload);
    }
    expect(rows[2].vendorReference).toBe(records[0].vendorReference);

    const submissionAttempts = (await attemptsOf(w, jobId)).filter((a) => a.stage === 'SUBMISSION');
    expect(submissionAttempts.map((a) => [a.outcome, a.errorCode])).toEqual([
      ['RETRY_SCHEDULED', 'VENDOR_UNAVAILABLE'],
      ['RETRY_SCHEDULED', 'VENDOR_UNAVAILABLE'],
      ['SUCCESS', null],
    ]);
    expect(await geminiCalls(w, jobId)).toBe(1);
  });

  it('accept_then_timeout → resend gets 409 → COMPLETED, still one vendor record', async () => {
    const w = await run({ scenario: 'accept_then_timeout' });
    const jobId = await w.seedJob();

    const job = await w.waitForStatus(jobId, ['COMPLETED', 'FAILED']);
    const { records } = w.vendor.state();
    expect(records).toHaveLength(1);
    expect(job).toMatchObject({
      status: 'COMPLETED',
      vendorReference: records[0].vendorReference,
    });

    const rows = await rowsOf(w, jobId);
    expect(rows.map((r) => [r.status, r.httpStatus, r.errorCode])).toEqual([
      ['SENDING', null, 'VENDOR_UNAVAILABLE'],
      ['CONFIRMED', 409, null],
    ]);
  });

  it('5xx_always → FAILED at SUBMISSION, extraction kept, Gemini called once', async () => {
    const w = await run({ scenario: '5xx_always' }, { VENDOR_MAX_ATTEMPTS: '3' });
    const jobId = await w.seedJob();

    const job = await w.waitForStatus(jobId, ['COMPLETED', 'FAILED']);
    expect(job).toMatchObject({
      status: 'FAILED',
      failedStage: 'SUBMISSION',
      errorCode: 'VENDOR_UNAVAILABLE',
      errorMessage: SAFE_MESSAGES.VENDOR_UNAVAILABLE,
      attemptCount: 3,
      nextRetryAt: null,
      vendorReference: null,
    });
    expect(job.extractionResult).toEqual(
      expect.objectContaining({ totalAmount: expect.any(Number) }),
    );

    // Retries ran out: the outcome of each send stays open for reconciliation (ADR-0002).
    const rows = await rowsOf(w, jobId);
    expect(rows.map((r) => r.status)).toEqual(['SENDING', 'SENDING', 'SENDING']);
    expect(w.vendor.state().records).toHaveLength(0);
    expect(await geminiCalls(w, jobId)).toBe(1);
  });

  it('vendor stopped, then started again within the retry window → COMPLETED', async () => {
    const w = await run({ scenario: 'ok' });
    await w.vendor.close();
    const jobId = await w.seedJob();

    // Wait until a send has failed against the stopped vendor and a retry is scheduled.
    const until = performance.now() + 10_000;
    while (
      !(await attemptsOf(w, jobId)).some(
        (a) => a.stage === 'SUBMISSION' && a.outcome === 'RETRY_SCHEDULED',
      )
    ) {
      if (performance.now() > until) throw new Error('no submission retry was scheduled');
      await sleep(25);
    }
    await w.vendor.listen(w.vendorPort);

    const job = await w.waitForStatus(jobId, ['COMPLETED', 'FAILED']);
    expect(job.status).toBe('COMPLETED');
    expect(w.vendor.state().records).toHaveLength(1);
    const rows = await rowsOf(w, jobId);
    expect(rows.at(-1)).toMatchObject({ status: 'CONFIRMED', httpStatus: 201 });
    expect(rows.slice(0, -1).every((r) => r.status === 'SENDING' && r.httpStatus === null)).toBe(
      true,
    );
  });

  it('reject → row REJECTED, job FAILED with VENDOR_REJECTED after one send', async () => {
    const w = await run({ scenario: 'reject' });
    const jobId = await w.seedJob();

    const job = await w.waitForStatus(jobId, ['COMPLETED', 'FAILED']);
    expect(job).toMatchObject({
      status: 'FAILED',
      failedStage: 'SUBMISSION',
      errorCode: 'VENDOR_REJECTED',
    });
    const rows = await rowsOf(w, jobId);
    expect(rows.map((r) => [r.status, r.httpStatus])).toEqual([['REJECTED', 400]]);
    expect(rows[0].completedAt).toBeInstanceOf(Date);
  });
});
