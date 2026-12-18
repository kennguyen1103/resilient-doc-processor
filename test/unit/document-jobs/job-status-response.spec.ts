import { SAFE_MESSAGES } from '../../../src/common/errors/safe-messages';
import { toJobStatusResponse } from '../../../src/document-jobs/dto/job-status-response.dto';
import { DocumentJob } from '../../../src/document-jobs/entities/document-job.entity';
import type { JobStage } from '../../../src/document-jobs/entities/job-enums';
import type { JobStatus } from '../../../src/document-jobs/job-status';

const EXTRACTION = { invoiceNumber: 'INV-1', total: 42 };

function job(overrides: Partial<DocumentJob> = {}): DocumentJob {
  return Object.assign(new DocumentJob(), {
    id: '33333333-3333-4333-8333-333333333333',
    status: 'RECEIVED',
    createdAt: new Date('2026-12-18T10:00:00.000Z'),
    updatedAt: new Date('2026-12-18T10:00:05.123Z'),
    attemptCount: 0,
    nextRetryAt: null,
    failedStage: null,
    errorCode: null,
    errorMessage: null,
    // Stored on the row in every case below, to check the response hides it when it should.
    extractionResult: EXTRACTION,
    vendorReference: 'VND-9',
    ...overrides,
  });
}

describe('toJobStatusResponse', () => {
  it('maps a job to the response shape with ISO dates', () => {
    expect(
      toJobStatusResponse(
        job({
          status: 'EXTRACTING',
          attemptCount: 2,
          nextRetryAt: new Date('2026-12-18T10:01:00.000Z'),
        }),
      ),
    ).toEqual({
      jobId: '33333333-3333-4333-8333-333333333333',
      status: 'EXTRACTING',
      createdAt: '2026-12-18T10:00:00.000Z',
      updatedAt: '2026-12-18T10:00:05.123Z',
      attemptCount: 2,
      nextRetryAt: '2026-12-18T10:01:00.000Z',
      failedStage: null,
      error: null,
      extraction: null,
      vendorReference: null,
      retryable: false,
    });
  });

  it.each<[JobStatus, string | null, boolean]>([
    ['FAILED', 'AI_DEADLINE_EXCEEDED', true],
    ['FAILED', 'VENDOR_UNAVAILABLE', true],
    ['FAILED', 'QUEUE_UNAVAILABLE', true],
    ['FAILED', 'AI_REJECTED', false],
    ['FAILED', 'VENDOR_REJECTED', false],
    ['COMPLETED', null, false],
    ['EXTRACTING', 'AI_RATE_LIMITED', false],
  ])('%s with %s: retryable %s', (status, errorCode, retryable) => {
    expect(toJobStatusResponse(job({ status, errorCode })).retryable).toBe(retryable);
  });

  it.each<[JobStatus, JobStage | null, boolean, boolean]>([
    ['RECEIVED', null, false, false],
    ['EXTRACTING', null, false, false],
    ['EXTRACTED', null, true, false],
    ['SUBMITTING', null, true, false],
    ['COMPLETED', null, true, true],
    ['FAILED', 'EXTRACTION', false, false],
    ['FAILED', 'SUBMISSION', true, false],
    ['FAILED', null, false, false],
  ])(
    '%s (failed stage %s): extraction %s, vendorReference %s',
    (status, failedStage, hasExtraction, hasVendorReference) => {
      const res = toJobStatusResponse(job({ status, failedStage }));
      expect(res.extraction).toEqual(hasExtraction ? EXTRACTION : null);
      expect(res.vendorReference).toBe(hasVendorReference ? 'VND-9' : null);
    },
  );

  it('returns null extraction when the column is empty', () => {
    expect(
      toJobStatusResponse(job({ status: 'EXTRACTED', extractionResult: null })).extraction,
    ).toBeNull();
  });

  it('takes the error message from the safe table, never from the stored message', () => {
    const res = toJobStatusResponse(
      job({
        status: 'FAILED',
        errorCode: 'QUEUE_UNAVAILABLE',
        errorMessage: 'ECONNREFUSED redis:6379',
      }),
    );
    expect(res.error).toEqual({
      code: 'QUEUE_UNAVAILABLE',
      message: SAFE_MESSAGES.QUEUE_UNAVAILABLE,
    });
    expect(JSON.stringify(res)).not.toContain('ECONNREFUSED');
  });

  it.each(['SOMETHING_NEW', 'toString', '__proto__'])(
    'uses the generic message for unknown code %s',
    (errorCode) => {
      expect(toJobStatusResponse(job({ status: 'FAILED', errorCode })).error).toEqual({
        code: errorCode,
        message: SAFE_MESSAGES.INTERNAL_ERROR,
      });
    },
  );
});
