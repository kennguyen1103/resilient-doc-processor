import { createHash } from 'node:crypto';
import type { Repository } from 'typeorm';
import type { Clock } from '../../../src/common/clock';
import { SAFE_MESSAGES } from '../../../src/common/errors/safe-messages';
import { DocumentJob } from '../../../src/document-jobs/entities/document-job.entity';
import { JobAttempt } from '../../../src/document-jobs/entities/job-attempt.entity';
import { RetryPolicy, vendorMaxAttempts } from '../../../src/retry/retry-policy';
import { VendorSubmission } from '../../../src/vendor-submission/entities/vendor-submission.entity';
import { ClassifiedVendorError } from '../../../src/vendor-submission/ports/vendor-error';
import type { VendorPort } from '../../../src/vendor-submission/ports/vendor.port';
import { VendorSubmissionService } from '../../../src/vendor-submission/vendor-submission.service';
import { createCapturingLogger } from '../../support/log-capture';
import { testConfig } from '../../support/test-config';
import { sampleExtraction } from '../../support/vendor-fixtures';

const NOW = new Date('2026-12-18T10:00:00.000Z');
const JOB_ID = '6f1c2b8e-9a4d-4c1e-8b2a-3d5e7f9a1b2c';
const PAYLOAD = { documentNumber: 'INV-2026-0042', total: 110 };
const PAYLOAD_HASH = createHash('sha256').update(JSON.stringify(PAYLOAD)).digest('hex');

function jobRow(values: Partial<DocumentJob> = {}): DocumentJob {
  return {
    id: JOB_ID,
    status: 'SUBMITTING',
    attemptCount: 1,
    manualRetryCount: 0,
    extractionResult: sampleExtraction(),
    ...values,
  } as DocumentJob;
}

interface SetupOptions {
  before?: DocumentJob | null;
  claimed?: DocumentJob | null;
  /** Highest `vendor_submissions.attempt_no` (send number) already stored for the job. */
  lastAttemptNo?: number | null;
  /** Highest SUBMISSION `job_attempts.attempt_no` already stored in the job's current round. */
  lastRoundAttemptNo?: number | null;
  maxAttempts?: number;
}

function setup(options: SetupOptions = {}) {
  const before = options.before === undefined ? jobRow({ status: 'EXTRACTED' }) : options.before;
  const claimed = options.claimed === undefined ? jobRow() : options.claimed;
  const calls: string[] = [];

  const qb = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({ affected: claimed ? 1 : 0 }),
  };
  const em = {
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    insert: jest.fn().mockResolvedValue({}),
  };
  const jobAttempts = {
    maximum: jest
      .fn()
      .mockResolvedValue(
        options.lastRoundAttemptNo === undefined
          ? (options.lastAttemptNo ?? null)
          : options.lastRoundAttemptNo,
      ),
  };
  const jobs = {
    findOneBy: jest.fn().mockResolvedValueOnce(before).mockResolvedValueOnce(claimed),
    createQueryBuilder: jest.fn().mockReturnValue(qb),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    manager: {
      transaction: jest.fn((fn: (m: typeof em) => Promise<unknown>) => fn(em)),
      getRepository: jest.fn(() => jobAttempts),
    },
  };
  const submissions = {
    maximum: jest.fn().mockResolvedValue(options.lastAttemptNo ?? null),
    insert: jest.fn(async () => {
      calls.push('insert');
      return { identifiers: [{ id: '42' }] };
    }),
  };
  const vendor = {
    preparePayload: jest.fn().mockReturnValue({ payload: PAYLOAD, payloadVersion: 'v1' }),
    submit: jest.fn(async () => {
      calls.push('submit');
      return { vendorReference: 'VND-000001', httpStatus: 201, duplicate: false };
    }),
  };
  const clock: Clock = { now: () => NOW };
  const config = testConfig({
    VENDOR_TIMEOUT_MS: '2500',
    RETRY_BASE_DELAY_MS: '1000',
    RETRY_SERVER_DELAY_JITTER_MS: '500',
    VENDOR_RETRY_MAX_DELAY_MS: '600000',
  });
  const policy = new RetryPolicy(
    {
      ...config.retry,
      maxDelayMs: config.vendor.retryMaxDelayMs,
      maxAttempts: vendorMaxAttempts(options.maxAttempts ?? 8),
    },
    clock,
    () => 1,
  );
  const capture = createCapturingLogger('worker');
  const service = new VendorSubmissionService(
    jobs as unknown as Repository<DocumentJob>,
    submissions as unknown as Repository<VendorSubmission>,
    vendor as unknown as VendorPort,
    policy,
    clock,
    config,
    capture.logger,
  );

  /** `em.update` calls on one entity: [where, values]. */
  const updatesOf = (entity: unknown) =>
    em.update.mock.calls
      .filter(([target]) => target === entity)
      .map(([, where, values]) => ({
        where,
        values,
      }));
  const attempts = () =>
    em.insert.mock.calls.filter(([target]) => target === JobAttempt).map(([, values]) => values);

  return {
    service,
    jobs,
    jobAttempts,
    submissions,
    vendor,
    em,
    qb,
    capture,
    calls,
    updatesOf,
    attempts,
  };
}

const unavailable = () =>
  new ClassifiedVendorError('VENDOR_UNAVAILABLE', { httpStatus: 503, detail: 'http_status=503' });

describe('VendorSubmissionService', () => {
  it('claims from EXTRACTED/SUBMITTING, writes the SENDING row before the call, then completes', async () => {
    const t = setup();
    await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });

    expect(t.qb.set).toHaveBeenCalledWith({ status: 'SUBMITTING' });
    expect(t.qb.andWhere).toHaveBeenCalledWith('status IN (:...statuses)', {
      statuses: ['EXTRACTED', 'SUBMITTING'],
    });
    expect(t.vendor.preparePayload).toHaveBeenCalledWith(sampleExtraction());
    expect(t.submissions.insert).toHaveBeenCalledWith({
      jobId: JOB_ID,
      idempotencyKey: JOB_ID,
      attemptNo: 1,
      status: 'SENDING',
      payload: PAYLOAD,
      payloadHash: PAYLOAD_HASH,
      payloadVersion: 'v1',
      sentAt: NOW,
    });
    expect(t.calls).toEqual(['insert', 'submit']);
    expect(t.vendor.submit).toHaveBeenCalledWith(JOB_ID, PAYLOAD, { timeoutMs: 2500 });

    expect(t.updatesOf(DocumentJob)).toEqual([
      {
        where: { id: JOB_ID, status: 'SUBMITTING' },
        values: expect.objectContaining({
          status: 'COMPLETED',
          vendorReference: 'VND-000001',
          attemptCount: 1,
          nextRetryAt: null,
          errorCode: null,
          failedStage: null,
        }),
      },
    ]);
    expect(t.updatesOf(VendorSubmission)).toEqual([
      {
        where: { id: '42' },
        values: {
          status: 'CONFIRMED',
          httpStatus: 201,
          vendorReference: 'VND-000001',
          completedAt: NOW,
        },
      },
    ]);
    expect(t.attempts()).toEqual([
      expect.objectContaining({
        jobId: JOB_ID,
        stage: 'SUBMISSION',
        attemptNo: 1,
        outcome: 'SUCCESS',
        httpStatus: 201,
      }),
    ]);
  });

  it('treats a 409 duplicate as success', async () => {
    const t = setup({ lastAttemptNo: 1 });
    t.vendor.submit.mockResolvedValueOnce({
      vendorReference: 'VND-000001',
      httpStatus: 409,
      duplicate: true,
    });
    await t.service.process(JOB_ID);
    expect(t.updatesOf(VendorSubmission)[0].values).toMatchObject({
      status: 'CONFIRMED',
      httpStatus: 409,
    });
    expect(t.updatesOf(DocumentJob)[0].values).toMatchObject({ status: 'COMPLETED' });
  });

  it('continues the send and attempt numbers from the rows already stored', async () => {
    const t = setup({ lastAttemptNo: 3 });
    await t.service.process(JOB_ID);
    expect(t.submissions.maximum).toHaveBeenCalledWith('attemptNo', { jobId: JOB_ID });
    expect(t.jobAttempts.maximum).toHaveBeenCalledWith('attemptNo', {
      jobId: JOB_ID,
      stage: 'SUBMISSION',
      retryRound: 0,
    });
    expect(t.submissions.insert).toHaveBeenCalledWith(expect.objectContaining({ attemptNo: 4 }));
    expect(t.attempts()).toEqual([expect.objectContaining({ retryRound: 0, attemptNo: 4 })]);
  });

  it('starts a manual retry round at attempt 1 while the send number continues (T18)', async () => {
    // Round 0 used up all 8 attempts; round 1 must not be counted as attempt 9.
    const t = setup({
      claimed: jobRow({ manualRetryCount: 1 }),
      lastAttemptNo: 8,
      lastRoundAttemptNo: null,
      maxAttempts: 8,
    });
    t.vendor.submit.mockRejectedValue(unavailable());

    const result = await t.service.process(JOB_ID);

    expect(result).toMatchObject({ action: 'retry' });
    expect(t.jobAttempts.maximum).toHaveBeenCalledWith('attemptNo', {
      jobId: JOB_ID,
      stage: 'SUBMISSION',
      retryRound: 1,
    });
    expect(t.submissions.insert).toHaveBeenCalledWith(expect.objectContaining({ attemptNo: 9 }));
    expect(t.attempts()).toEqual([
      expect.objectContaining({
        stage: 'SUBMISSION',
        retryRound: 1,
        attemptNo: 1,
        outcome: 'RETRY_SCHEDULED',
      }),
    ]);
    expect(t.updatesOf(DocumentJob)[0].values).toMatchObject({ attemptCount: 1 });
  });

  it.each(['RECEIVED', 'EXTRACTING', 'COMPLETED', 'FAILED'] as const)(
    'skips a job in %s without calling the vendor',
    async (status) => {
      const t = setup({ before: jobRow({ status }) });
      await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });
      expect(t.qb.execute).not.toHaveBeenCalled();
      expect(t.vendor.submit).not.toHaveBeenCalled();
    },
  );

  it('skips a missing job and a lost claim', async () => {
    const missing = setup({ before: null });
    await expect(missing.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });
    expect(missing.vendor.submit).not.toHaveBeenCalled();

    const lost = setup({ claimed: null });
    await expect(lost.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });
    expect(lost.submissions.insert).not.toHaveBeenCalled();
    expect(lost.vendor.submit).not.toHaveBeenCalled();
  });

  it('5xx → retry with exponential backoff; the row stays SENDING', async () => {
    const t = setup({ lastAttemptNo: 1 });
    t.vendor.submit.mockRejectedValueOnce(unavailable());

    // attempt 2, random() = 1: 1000 * 2^1 = 2000 ms
    const retryAt = new Date(NOW.getTime() + 2000);
    await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'retry', retryAt });

    expect(t.updatesOf(DocumentJob)[0].values).toEqual({
      attemptCount: 2,
      nextRetryAt: retryAt,
      errorCode: 'VENDOR_UNAVAILABLE',
    });
    expect(t.updatesOf(VendorSubmission)).toEqual([
      { where: { id: '42' }, values: { httpStatus: 503, errorCode: 'VENDOR_UNAVAILABLE' } },
    ]);
    expect(t.attempts()).toEqual([
      expect.objectContaining({
        stage: 'SUBMISSION',
        attemptNo: 2,
        outcome: 'RETRY_SCHEDULED',
        errorCode: 'VENDOR_UNAVAILABLE',
        httpStatus: 503,
        retryDelayMs: 2000,
      }),
    ]);
  });

  it('429 with Retry-After → follows the server delay plus jitter', async () => {
    const t = setup();
    t.vendor.submit.mockRejectedValueOnce(
      new ClassifiedVendorError('VENDOR_RATE_LIMITED', { httpStatus: 429, serverDelayMs: 2000 }),
    );
    // 2000 + floor(1 * 500)
    await expect(t.service.process(JOB_ID)).resolves.toEqual({
      action: 'retry',
      retryAt: new Date(NOW.getTime() + 2500),
    });
  });

  it('a timeout (no HTTP status) is retried with the row left SENDING', async () => {
    const t = setup();
    t.vendor.submit.mockRejectedValueOnce(new ClassifiedVendorError('VENDOR_UNAVAILABLE'));
    await expect(t.service.process(JOB_ID)).resolves.toMatchObject({ action: 'retry' });
    expect(t.updatesOf(VendorSubmission)[0].values).toEqual({
      httpStatus: null,
      errorCode: 'VENDOR_UNAVAILABLE',
    });
  });

  it('attempts used up → FAILED at SUBMISSION; the row stays SENDING, extraction kept', async () => {
    const t = setup({ lastAttemptNo: 7, maxAttempts: 8 });
    t.vendor.submit.mockRejectedValueOnce(unavailable());
    await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });

    const [job] = t.updatesOf(DocumentJob);
    expect(job.values).toEqual({
      status: 'FAILED',
      failedStage: 'SUBMISSION',
      errorCode: 'VENDOR_UNAVAILABLE',
      errorMessage: SAFE_MESSAGES.VENDOR_UNAVAILABLE,
      attemptCount: 8,
      nextRetryAt: null,
    });
    expect(job.values).not.toHaveProperty('extractionResult');
    expect(t.updatesOf(VendorSubmission)[0].values).toEqual({
      httpStatus: 503,
      errorCode: 'VENDOR_UNAVAILABLE',
      completedAt: null,
    });
    expect(t.attempts()).toEqual([
      expect.objectContaining({ attemptNo: 8, outcome: 'FAILED', errorCode: 'VENDOR_UNAVAILABLE' }),
    ]);
    expect(t.capture.lines).toContainEqual(
      expect.objectContaining({ reason: 'MAX_ATTEMPTS', status: 'FAILED' }),
    );
  });

  it('vendor rejection → row REJECTED, job FAILED with a safe message', async () => {
    const t = setup();
    t.vendor.submit.mockRejectedValueOnce(
      new ClassifiedVendorError('VENDOR_REJECTED', { httpStatus: 422 }),
    );
    await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });
    expect(t.updatesOf(VendorSubmission)[0].values).toEqual({
      status: 'REJECTED',
      httpStatus: 422,
      errorCode: 'VENDOR_REJECTED',
      completedAt: NOW,
    });
    expect(t.updatesOf(DocumentJob)[0].values).toMatchObject({
      status: 'FAILED',
      failedStage: 'SUBMISSION',
      errorCode: 'VENDOR_REJECTED',
      errorMessage: SAFE_MESSAGES.VENDOR_REJECTED,
    });
  });

  it('stops quietly when another run moved the job during the call', async () => {
    const t = setup();
    t.em.update.mockResolvedValueOnce({ affected: 0 });
    await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });
    expect(t.jobs.update).not.toHaveBeenCalled();
  });

  it('an unexpected error marks the job FAILED at SUBMISSION and is rethrown', async () => {
    const t = setup();
    const boom = Object.assign(new Error('ER_LOCK_DEADLOCK: secret details'), {
      code: 'ER_LOCK_DEADLOCK',
    });
    t.vendor.submit.mockRejectedValueOnce(boom);
    await expect(t.service.process(JOB_ID)).rejects.toBe(boom);
    expect(t.jobs.update).toHaveBeenCalledWith(
      { id: JOB_ID, status: 'SUBMITTING' },
      expect.objectContaining({
        status: 'FAILED',
        failedStage: 'SUBMISSION',
        errorCode: 'INTERNAL_ERROR',
      }),
    );
    expect(t.capture.raw()).not.toContain('secret details');
  });

  it('never logs the payload or the extraction', async () => {
    const t = setup();
    await t.service.process(JOB_ID);
    const logs = t.capture.raw();
    expect(logs).not.toContain('INV-2026-0042');
    expect(logs).not.toContain('Consulting');
  });
});
