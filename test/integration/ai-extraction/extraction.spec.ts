import { setTimeout as sleep } from 'node:timers/promises';
import { SAFE_MESSAGES } from '../../../src/common/errors/safe-messages';
import { extractionQueueJobId } from '../../../src/document-jobs/document-jobs.service';
import type { JobAttempt } from '../../../src/document-jobs/entities/job-attempt.entity';
import { submissionQueueJobId } from '../../../src/queue/queue-names';
import { startWorker, type TestWorker } from '../../support/integration-worker';

/**
 * Extraction processor (T14) on real MySQL and Redis with the mock Gemini adapter. Delays,
 * timeouts and the deadline are shortened via env. One worker per scenario, since the
 * scenario is configuration.
 */
describe('extraction processor (integration)', () => {
  let worker: TestWorker | undefined;

  afterEach(async () => {
    await worker?.close();
    worker = undefined;
  });

  const run = async (env: NodeJS.ProcessEnv): Promise<TestWorker> => {
    // The submission consumer is stopped, so the run ends in EXTRACTED (T17 has its own tests).
    worker = await startWorker({ RETRY_BASE_DELAY_MS: '50', ...env }, { runSubmission: false });
    return worker;
  };

  const attemptsOf = (w: TestWorker, jobId: string): Promise<JobAttempt[]> =>
    w.db
      .getRepository<JobAttempt>('JobAttempt')
      .find({ where: { jobId }, order: { attemptNo: 'ASC' } });

  it('success → EXTRACTED with one attempt, and submit-<jobId> enqueued', async () => {
    const w = await run({ MOCK_GEMINI_SCENARIO: 'success' });
    const jobId = await w.seedJob();

    const job = await w.waitForStatus(jobId, ['EXTRACTED', 'FAILED']);
    expect(job).toMatchObject({
      status: 'EXTRACTED',
      attemptCount: 1,
      errorCode: null,
      nextRetryAt: null,
    });
    expect(job.extractionResult).toEqual(expect.objectContaining({}));
    expect(job.extractionDeadlineAt).toBeInstanceOf(Date);

    const attempts = await attemptsOf(w, jobId);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      stage: 'EXTRACTION',
      attemptNo: 1,
      outcome: 'SUCCESS',
      errorCode: null,
    });
    expect(attempts[0].modelVersion).toEqual(expect.any(String));

    const submission = await w.submissionQueue.getJob(submissionQueueJobId(jobId));
    expect(submission?.data).toMatchObject({ jobId });
  });

  it('rate_limit_then_success → 3 attempts, each retry after the server delay, then EXTRACTED', async () => {
    const w = await run({
      MOCK_GEMINI_SCENARIO: 'rate_limit_then_success',
      MOCK_GEMINI_FAILURES: '2',
      MOCK_GEMINI_RETRY_DELAY_S: '1',
      GEMINI_RETRY_DELAY_SAFETY_MS: '0',
      RETRY_SERVER_DELAY_JITTER_MS: '0',
    });
    const jobId = await w.seedJob();

    const job = await w.waitForStatus(jobId, ['EXTRACTED', 'FAILED']);
    expect(job).toMatchObject({ status: 'EXTRACTED', attemptCount: 3 });

    const attempts = await attemptsOf(w, jobId);
    expect(attempts.map((a) => [a.outcome, a.errorCode, a.httpStatus])).toEqual([
      ['RETRY_SCHEDULED', 'AI_RATE_LIMITED', 429],
      ['RETRY_SCHEDULED', 'AI_RATE_LIMITED', 429],
      ['SUCCESS', null, null],
    ]);
    expect(attempts[0].retryDelayMs).toBe(1000);
    // Attempts are recorded when each call ends; the mock latency is the same for every call,
    // so the gap between two records is at least the delay the server asked for.
    for (let i = 1; i < attempts.length; i++) {
      const gap = attempts[i].createdAt.getTime() - attempts[i - 1].createdAt.getTime();
      expect(gap).toBeGreaterThanOrEqual(1000);
    }
  });

  it.each(['invalid_response', 'placeholder_values'])(
    '%s → FAILED with AI_INVALID_RESPONSE after 3 attempts',
    async (scenario) => {
      const w = await run({ MOCK_GEMINI_SCENARIO: scenario });
      const jobId = await w.seedJob();

      const job = await w.waitForStatus(jobId, ['EXTRACTED', 'FAILED']);
      expect(job).toMatchObject({
        status: 'FAILED',
        failedStage: 'EXTRACTION',
        errorCode: 'AI_INVALID_RESPONSE',
        errorMessage: SAFE_MESSAGES.AI_INVALID_RESPONSE,
        attemptCount: 3,
        nextRetryAt: null,
      });
      const attempts = await attemptsOf(w, jobId);
      expect(attempts.map((a) => [a.outcome, a.errorCode])).toEqual([
        ['RETRY_SCHEDULED', 'AI_INVALID_RESPONSE'],
        ['RETRY_SCHEDULED', 'AI_INVALID_RESPONSE'],
        ['FAILED', 'AI_INVALID_RESPONSE'],
      ]);
    },
  );

  it('slow with a short deadline → AI_TIMEOUT attempts, then FAILED with AI_DEADLINE_EXCEEDED', async () => {
    const w = await run({
      MOCK_GEMINI_SCENARIO: 'slow',
      GEMINI_CALL_TIMEOUT_MS: '500',
      EXTRACTION_DEADLINE_MS: '900',
    });
    const jobId = await w.seedJob();

    const job = await w.waitForStatus(jobId, ['EXTRACTED', 'FAILED']);
    expect(job).toMatchObject({
      status: 'FAILED',
      failedStage: 'EXTRACTION',
      errorCode: 'AI_DEADLINE_EXCEEDED',
      errorMessage: SAFE_MESSAGES.AI_DEADLINE_EXCEEDED,
    });
    const attempts = await attemptsOf(w, jobId);
    expect(attempts.length).toBeGreaterThanOrEqual(1);
    expect(attempts.every((a) => a.errorCode === 'AI_TIMEOUT')).toBe(true);
    // No call ran past the deadline: the last one was cut to the time that was left.
    expect(attempts.every((a) => (a.durationMs ?? 0) <= 600)).toBe(true);
  });

  it('daily_quota_exhausted → FAILED with AI_QUOTA_EXHAUSTED after one attempt', async () => {
    const w = await run({ MOCK_GEMINI_SCENARIO: 'daily_quota_exhausted' });
    const jobId = await w.seedJob();

    const job = await w.waitForStatus(jobId, ['EXTRACTED', 'FAILED']);
    expect(job).toMatchObject({
      status: 'FAILED',
      failedStage: 'EXTRACTION',
      errorCode: 'AI_QUOTA_EXHAUSTED',
      attemptCount: 1,
    });
    const attempts = await attemptsOf(w, jobId);
    expect(attempts.map((a) => [a.outcome, a.errorCode, a.httpStatus])).toEqual([
      ['FAILED', 'AI_QUOTA_EXHAUSTED', 429],
    ]);
  });

  it('a job already EXTRACTED only gets its submission enqueued (crash before enqueue)', async () => {
    const w = await run({ MOCK_GEMINI_SCENARIO: 'success' });
    const jobId = await w.seedJob({ status: 'EXTRACTED', attemptCount: 1 });

    await waitFor(
      async () => (await w.submissionQueue.getJob(submissionQueueJobId(jobId))) != null,
    );
    expect(await attemptsOf(w, jobId)).toHaveLength(0);
  });

  it('a duplicate delivery for a FAILED job is ignored', async () => {
    const w = await run({ MOCK_GEMINI_SCENARIO: 'success' });
    const jobId = await w.seedJob({ status: 'FAILED', errorCode: 'AI_REJECTED' });

    await waitFor(
      async () =>
        (await w.extractionQueue.getJob(extractionQueueJobId(jobId)))?.finishedOn !== undefined,
    );
    expect(await w.waitForStatus(jobId, ['FAILED'])).toMatchObject({ errorCode: 'AI_REJECTED' });
    expect(await attemptsOf(w, jobId)).toHaveLength(0);
    expect(await w.submissionQueue.getJob(submissionQueueJobId(jobId))).toBeUndefined();
  });

  it('the queue-wide limiter spaces Gemini calls', async () => {
    const w = await run({
      MOCK_GEMINI_SCENARIO: 'success',
      GEMINI_RATE_LIMIT_MAX: '1',
      GEMINI_RATE_LIMIT_WINDOW_MS: '1000',
    });
    const first = await w.seedJob();
    const second = await w.seedJob();
    await w.waitForStatus(first, ['EXTRACTED']);
    await w.waitForStatus(second, ['EXTRACTED']);

    const [a] = await attemptsOf(w, first);
    const [b] = await attemptsOf(w, second);
    const gap = Math.abs(b.createdAt.getTime() - a.createdAt.getTime());
    expect(gap).toBeGreaterThanOrEqual(900);
  });
});

async function waitFor(check: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const until = performance.now() + timeoutMs;
  while (!(await check())) {
    if (performance.now() > until) throw new Error('condition not met in time');
    await sleep(25);
  }
}
