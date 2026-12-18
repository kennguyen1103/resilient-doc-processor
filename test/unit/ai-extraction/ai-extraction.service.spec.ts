import type { Queue } from 'bullmq';
import type { Repository } from 'typeorm';
import { AiExtractionService } from '../../../src/ai-extraction/ai-extraction.service';
import { ClassifiedAiError } from '../../../src/ai-extraction/ports/ai-error';
import type {
  DocumentExtractionPort,
  ExtractionResult,
} from '../../../src/ai-extraction/ports/document-extraction.port';
import type { Clock } from '../../../src/common/clock';
import { SAFE_MESSAGES } from '../../../src/common/errors/safe-messages';
import type { DocumentJob } from '../../../src/document-jobs/entities/document-job.entity';
import { AI_MAX_ATTEMPTS, RetryPolicy } from '../../../src/retry/retry-policy';
import type { StorageService } from '../../../src/storage/storage.service';
import { createCapturingLogger } from '../../support/log-capture';
import { testConfig } from '../../support/test-config';

const NOW = new Date('2026-12-18T10:00:00.000Z');
const JOB_ID = '6f1c2b8e-9a4d-4c1e-8b2a-3d5e7f9a1b2c';
const at = (offsetMs: number): Date => new Date(NOW.getTime() + offsetMs);

const RESULT: ExtractionResult = {
  extraction: { invoiceNumber: 'INV-1' } as unknown as ExtractionResult['extraction'],
  meta: {
    modelVersion: 'gemini-3.8-flash',
    responseId: 'r-1',
    promptTokens: 10,
    outputTokens: 20,
    thoughtsTokens: 5,
  },
};

function jobRow(values: Partial<DocumentJob> = {}): DocumentJob {
  return {
    id: JOB_ID,
    status: 'EXTRACTING',
    mimeType: 'application/pdf',
    storagePath: 'file.pdf',
    attemptCount: 0,
    manualRetryCount: 0,
    extractionDeadlineAt: at(15 * 60 * 1000),
    ...values,
  } as DocumentJob;
}

function setup(options: { before?: DocumentJob; claimed?: DocumentJob | null } = {}) {
  const before = options.before ?? jobRow({ status: 'RECEIVED', extractionDeadlineAt: null });
  const claimed = options.claimed === undefined ? jobRow() : options.claimed;

  const execute = jest.fn().mockResolvedValue({ affected: claimed ? 1 : 0 });
  const qb = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    setParameter: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    execute,
  };
  const em = {
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    insert: jest.fn().mockResolvedValue({}),
  };
  const jobs = {
    findOneBy: jest.fn().mockResolvedValueOnce(before).mockResolvedValueOnce(claimed),
    createQueryBuilder: jest.fn().mockReturnValue(qb),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    manager: { transaction: jest.fn((fn: (m: typeof em) => Promise<unknown>) => fn(em)) },
  };
  const extractor = { extract: jest.fn().mockResolvedValue(RESULT) };
  const queue = { add: jest.fn().mockResolvedValue({}) };
  const storage = { read: jest.fn().mockResolvedValue(Buffer.from('%PDF')) };
  const clock: Clock = { now: () => NOW };
  const config = testConfig({
    GEMINI_CALL_TIMEOUT_MS: '180000',
    RETRY_BASE_DELAY_MS: '1000',
    RETRY_SERVER_DELAY_JITTER_MS: '0',
  });
  const policy = new RetryPolicy({ ...config.retry, maxAttempts: AI_MAX_ATTEMPTS }, clock, () => 1);
  const capture = createCapturingLogger('worker');
  const service = new AiExtractionService(
    jobs as unknown as Repository<DocumentJob>,
    extractor as DocumentExtractionPort,
    queue as unknown as Queue,
    storage as unknown as StorageService,
    policy,
    clock,
    config,
    capture.logger,
  );
  return { service, jobs, em, qb, extractor, queue, capture };
}

describe('AiExtractionService', () => {
  it('extracts, saves EXTRACTED with a SUCCESS attempt, then enqueues submit-<jobId>', async () => {
    const t = setup();
    await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });

    expect(t.qb.andWhere).toHaveBeenCalledWith('status IN (:...statuses)', {
      statuses: ['RECEIVED', 'EXTRACTING'],
    });
    expect(t.qb.setParameter).toHaveBeenCalledWith('deadlineAt', at(15 * 60 * 1000));
    expect(t.extractor.extract).toHaveBeenCalledWith(
      { content: expect.any(Buffer), mimeType: 'application/pdf' },
      { timeoutMs: 180000, context: { jobId: JOB_ID, attemptNo: 1 } },
    );
    expect(t.em.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: JOB_ID, status: 'EXTRACTING' },
      expect.objectContaining({ status: 'EXTRACTED', attemptCount: 1, nextRetryAt: null }),
    );
    expect(t.em.insert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        jobId: JOB_ID,
        stage: 'EXTRACTION',
        retryRound: 0,
        attemptNo: 1,
        outcome: 'SUCCESS',
        modelVersion: 'gemini-3.8-flash',
        thoughtsTokens: 5,
      }),
    );
    expect(t.queue.add).toHaveBeenCalledWith('submit', expect.objectContaining({ jobId: JOB_ID }), {
      jobId: `submit-${JOB_ID}`,
    });
  });

  it('caps the call timeout at the time left before the deadline', async () => {
    const t = setup({ claimed: jobRow({ attemptCount: 2, extractionDeadlineAt: at(500) }) });
    await t.service.process(JOB_ID);
    expect(t.extractor.extract).toHaveBeenCalledWith(expect.anything(), {
      timeoutMs: 500,
      context: { jobId: JOB_ID, attemptNo: 3 },
    });
  });

  it('fails with AI_DEADLINE_EXCEEDED without calling Gemini once the deadline has passed', async () => {
    const t = setup({ claimed: jobRow({ attemptCount: 2, extractionDeadlineAt: at(-1) }) });
    await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });
    expect(t.extractor.extract).not.toHaveBeenCalled();
    expect(t.em.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: JOB_ID, status: 'EXTRACTING' },
      expect.objectContaining({
        status: 'FAILED',
        failedStage: 'EXTRACTION',
        errorCode: 'AI_DEADLINE_EXCEEDED',
        errorMessage: SAFE_MESSAGES.AI_DEADLINE_EXCEEDED,
      }),
    );
    expect(t.em.insert).not.toHaveBeenCalled();
  });

  it('records a RETRY_SCHEDULED attempt and asks for a retry on a retryable error', async () => {
    const t = setup();
    t.extractor.extract.mockRejectedValue(
      new ClassifiedAiError('AI_RATE_LIMITED', { httpStatus: 429, serverDelayMs: 14_000 }),
    );
    await expect(t.service.process(JOB_ID)).resolves.toEqual({
      action: 'retry',
      retryAt: at(14_000),
    });
    expect(t.em.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      attemptCount: 1,
      nextRetryAt: at(14_000),
      errorCode: 'AI_RATE_LIMITED',
    });
    expect(t.em.insert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        outcome: 'RETRY_SCHEDULED',
        errorCode: 'AI_RATE_LIMITED',
        httpStatus: 429,
        retryDelayMs: 14_000,
      }),
    );
    expect(t.queue.add).not.toHaveBeenCalled();
  });

  it('fails fast with the error code on a non-retryable error', async () => {
    const t = setup();
    t.extractor.extract.mockRejectedValue(
      new ClassifiedAiError('AI_QUOTA_EXHAUSTED', { httpStatus: 429 }),
    );
    await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });
    expect(t.em.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        status: 'FAILED',
        errorCode: 'AI_QUOTA_EXHAUSTED',
        errorMessage: SAFE_MESSAGES.AI_QUOTA_EXHAUSTED,
        attemptCount: 1,
      }),
    );
    expect(t.em.insert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: 'FAILED', errorCode: 'AI_QUOTA_EXHAUSTED' }),
    );
  });

  it('fails with AI_DEADLINE_EXCEEDED when the next retry would start after the deadline', async () => {
    const t = setup({ claimed: jobRow({ extractionDeadlineAt: at(100) }) });
    t.extractor.extract.mockRejectedValue(new ClassifiedAiError('AI_TIMEOUT'));
    await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });
    expect(t.em.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ status: 'FAILED', errorCode: 'AI_DEADLINE_EXCEEDED' }),
    );
    // The attempt keeps the code of the call itself.
    expect(t.em.insert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: 'FAILED', errorCode: 'AI_TIMEOUT' }),
    );
  });

  it('marks the job FAILED with INTERNAL_ERROR and rethrows on an unexpected error', async () => {
    const t = setup();
    const boom = new TypeError('secret upstream text');
    t.extractor.extract.mockRejectedValue(boom);
    await expect(t.service.process(JOB_ID)).rejects.toBe(boom);
    expect(t.jobs.update).toHaveBeenCalledWith(
      { id: JOB_ID, status: 'EXTRACTING' },
      expect.objectContaining({
        status: 'FAILED',
        failedStage: 'EXTRACTION',
        errorCode: 'INTERNAL_ERROR',
      }),
    );
    expect(t.capture.raw()).not.toContain('secret upstream text');
  });

  it('only enqueues the submission when the job is already EXTRACTED', async () => {
    const t = setup({ before: jobRow({ status: 'EXTRACTED' }) });
    await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });
    expect(t.queue.add).toHaveBeenCalledWith('submit', expect.anything(), {
      jobId: `submit-${JOB_ID}`,
    });
    expect(t.jobs.createQueryBuilder).not.toHaveBeenCalled();
    expect(t.extractor.extract).not.toHaveBeenCalled();
  });

  it('in a manual retry round, records the round and enqueues submit-<jobId>-r<n> (T18)', async () => {
    const t = setup({
      before: jobRow({ status: 'RECEIVED', manualRetryCount: 2, extractionDeadlineAt: null }),
      claimed: jobRow({ manualRetryCount: 2, attemptCount: 0 }),
    });
    await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });
    expect(t.extractor.extract).toHaveBeenCalledWith(expect.anything(), {
      timeoutMs: expect.any(Number),
      context: { jobId: JOB_ID, attemptNo: 1 },
    });
    expect(t.em.insert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ stage: 'EXTRACTION', retryRound: 2, attemptNo: 1 }),
    );
    expect(t.queue.add).toHaveBeenCalledWith('submit', expect.anything(), {
      jobId: `submit-${JOB_ID}-r2`,
    });
  });

  it('re-enqueues an already EXTRACTED job with the ID of its round', async () => {
    const t = setup({ before: jobRow({ status: 'EXTRACTED', manualRetryCount: 1 }) });
    await t.service.process(JOB_ID);
    expect(t.queue.add).toHaveBeenCalledWith('submit', expect.anything(), {
      jobId: `submit-${JOB_ID}-r1`,
    });
  });

  it.each(['FAILED', 'SUBMITTING', 'COMPLETED'] as const)(
    'skips a job in %s (duplicate delivery)',
    async (status) => {
      const t = setup({ before: jobRow({ status }) });
      await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });
      expect(t.jobs.createQueryBuilder).not.toHaveBeenCalled();
      expect(t.extractor.extract).not.toHaveBeenCalled();
      expect(t.queue.add).not.toHaveBeenCalled();
    },
  );

  it('stops when another run claimed the job first', async () => {
    const t = setup({ claimed: null });
    await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });
    expect(t.extractor.extract).not.toHaveBeenCalled();
  });

  it('records nothing when the job left EXTRACTING during the call', async () => {
    const t = setup();
    t.em.update.mockResolvedValue({ affected: 0 });
    await expect(t.service.process(JOB_ID)).resolves.toEqual({ action: 'done' });
    expect(t.em.insert).not.toHaveBeenCalled();
    expect(t.queue.add).not.toHaveBeenCalled();
    expect(t.jobs.update).not.toHaveBeenCalled();
  });
});
