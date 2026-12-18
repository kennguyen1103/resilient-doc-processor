import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import request from 'supertest';
import type { MockVendorSettings } from '../../../mock-vendor/src/mock-vendor';
import type { DocumentJob } from '../../../src/document-jobs/entities/document-job.entity';
import { JobAttempt } from '../../../src/document-jobs/entities/job-attempt.entity';
import { extractionQueueJobId } from '../../../src/queue/queue-names';
import { VendorSubmission } from '../../../src/vendor-submission/entities/vendor-submission.entity';
import { startApi, type TestApi } from '../../support/integration-api';
import { startWorker, type TestWorker } from '../../support/integration-worker';

const URL = '/api/v1/document-jobs';

/** A port nothing listens on, so Redis connections are refused. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** Row values a test may set; `extraction_result` is left out (its JSON type is `unknown`). */
type SeedValues = Partial<Omit<DocumentJob, 'extractionResult'>>;

/** Inserts a job row directly in a given state (no file, no queue entry). */
async function insertJob(api: TestApi, values: SeedValues): Promise<string> {
  const id = randomUUID();
  await api.db.getRepository<DocumentJob>('DocumentJob').insert({
    id,
    status: 'FAILED',
    originalFilename: 'invoice.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 10,
    storagePath: 'missing.pdf',
    checksum: randomBytes(32).toString('hex'),
    ...values,
  });
  return id;
}

/**
 * Manual retry (T18) on real MySQL and Redis, mock Gemini and the in-process mock vendor. The API
 * and the worker share one BullMQ prefix, so a retry enqueued by the API reaches the worker.
 */
describe('POST /api/v1/document-jobs/:jobId/retry (integration)', () => {
  describe('with a worker', () => {
    let worker: TestWorker | undefined;
    let api: TestApi | undefined;

    afterEach(async () => {
      await api?.close();
      await worker?.close();
      api = undefined;
      worker = undefined;
    });

    const start = async (
      env: NodeJS.ProcessEnv,
      vendor: Partial<MockVendorSettings> = {},
    ): Promise<{ w: TestWorker; a: TestApi }> => {
      worker = await startWorker(
        {
          RETRY_BASE_DELAY_MS: '20',
          RETRY_MAX_DELAY_MS: '50',
          RETRY_SERVER_DELAY_JITTER_MS: '0',
          MOCK_GEMINI_RETRY_DELAY_S: '0',
          GEMINI_RETRY_DELAY_SAFETY_MS: '0',
          ...env,
        },
        { vendor },
      );
      api = await startApi({}, { queuePrefix: worker.prefix });
      return { w: worker, a: api };
    };

    const attemptsOf = async (w: TestWorker, jobId: string): Promise<string[]> =>
      (
        await w.db.getRepository(JobAttempt).find({
          where: { jobId },
          order: { stage: 'ASC', retryRound: 'ASC', attemptNo: 'ASC' },
        })
      ).map((a) => `${a.stage}/r${a.retryRound}/#${a.attemptNo}/${a.outcome}`);

    it('Gemini rate_limit_always → FAILED; switch to success, retry → COMPLETED in round 1', async () => {
      const { w, a } = await start({ MOCK_GEMINI_SCENARIO: 'rate_limit_always' });
      const jobId = await w.seedJob();

      const failed = await w.waitForStatus(jobId, ['FAILED', 'COMPLETED'], 15_000);
      expect(failed).toMatchObject({
        status: 'FAILED',
        failedStage: 'EXTRACTION',
        errorCode: 'AI_RATE_LIMITED',
      });
      const before = await request(a.app.getHttpServer()).get(`${URL}/${jobId}`);
      expect(before.body).toMatchObject({ status: 'FAILED', retryable: true });

      (w.config.gemini.mock as { scenario: string }).scenario = 'success';
      const res = await request(a.app.getHttpServer()).post(`${URL}/${jobId}/retry`);

      expect(res.status).toBe(202);
      expect(res.body).toMatchObject({
        jobId,
        status: 'RECEIVED',
        attemptCount: 0,
        failedStage: null,
        error: null,
        nextRetryAt: null,
        retryable: false,
      });
      const done = await w.waitForStatus(jobId, ['COMPLETED', 'FAILED']);
      expect(done).toMatchObject({ status: 'COMPLETED', manualRetryCount: 1 });
      expect(done.extractionDeadlineAt?.getTime()).toBeGreaterThan(
        (failed.extractionDeadlineAt as Date).getTime(),
      );

      const round0 = Array.from({ length: 5 }, (_, i) => `EXTRACTION/r0/#${i + 1}/RETRY_SCHEDULED`);
      expect(await attemptsOf(w, jobId)).toEqual([
        ...round0,
        'EXTRACTION/r0/#6/FAILED',
        'EXTRACTION/r1/#1/SUCCESS',
        'SUBMISSION/r1/#1/SUCCESS',
      ]);
    });

    it('vendor 5xx_always → FAILED; switch vendor to ok, retry → COMPLETED, Gemini called once', async () => {
      const { w, a } = await start(
        {
          MOCK_GEMINI_SCENARIO: 'success',
          VENDOR_MAX_ATTEMPTS: '2',
          VENDOR_RETRY_MAX_DELAY_MS: '50',
        },
        { scenario: '5xx_always' },
      );
      const jobId = await w.seedJob();

      const failed = await w.waitForStatus(jobId, ['FAILED', 'COMPLETED']);
      expect(failed).toMatchObject({ failedStage: 'SUBMISSION', errorCode: 'VENDOR_UNAVAILABLE' });

      const vendorUrl = `http://127.0.0.1:${w.vendorPort}`;
      const switched = await fetch(`${vendorUrl}/__admin/scenario`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scenario: 'ok' }),
      });
      expect(switched.ok).toBe(true);

      const res = await request(a.app.getHttpServer()).post(`${URL}/${jobId}/retry`);
      expect(res.status).toBe(202);
      expect(res.body).toMatchObject({ status: 'EXTRACTED', retryable: false });
      expect(res.body.extraction).toEqual(failed.extractionResult);

      const done = await w.waitForStatus(jobId, ['COMPLETED', 'FAILED']);
      expect(done.status).toBe('COMPLETED');

      expect(await attemptsOf(w, jobId)).toEqual([
        'EXTRACTION/r0/#1/SUCCESS',
        'SUBMISSION/r0/#1/RETRY_SCHEDULED',
        'SUBMISSION/r0/#2/FAILED',
        'SUBMISSION/r1/#1/SUCCESS',
      ]);
      const state = (await (await fetch(`${vendorUrl}/__admin/state`)).json()) as {
        records: unknown[];
      };
      expect(state.records).toHaveLength(1);
      const sends = await w.db
        .getRepository(VendorSubmission)
        .find({ where: { jobId }, order: { attemptNo: 'ASC' } });
      expect(sends.map((s) => [s.attemptNo, s.status, s.idempotencyKey])).toEqual([
        [1, 'SENDING', jobId],
        [2, 'SENDING', jobId],
        [3, 'CONFIRMED', jobId],
      ]);
    });
  });

  describe('API only', () => {
    let api: TestApi;
    const created: string[] = [];

    beforeAll(async () => {
      api = await startApi({}, { queuePrefix: `it-${randomUUID()}` });
    });

    afterAll(async () => {
      for (const queue of [api.queue, api.submissionQueue]) await queue.obliterate({ force: true });
      for (const id of created) await api.db.query('DELETE FROM document_jobs WHERE id = ?', [id]);
      await api.close();
    });

    const seed = async (values: SeedValues): Promise<string> => {
      const id = await insertJob(api, values);
      created.push(id);
      return id;
    };
    const retry = (id: string) => request(api.app.getHttpServer()).post(`${URL}/${id}/retry`);

    it('two concurrent retries → one 202, one 409, one new queue entry', async () => {
      const id = await seed({ failedStage: 'EXTRACTION', errorCode: 'AI_DEADLINE_EXCEEDED' });

      const statuses = (await Promise.all([retry(id), retry(id)])).map((r) => r.status).sort();

      expect(statuses).toEqual([202, 409]);
      const queued = (await api.queue.getJobs()).filter((j) => j.data.jobId === id);
      expect(queued.map((j) => j.id)).toEqual([extractionQueueJobId(id, 1)]);
      const [row]: { manual_retry_count: number }[] = await api.db.query(
        'SELECT manual_retry_count FROM document_jobs WHERE id = ?',
        [id],
      );
      expect(row.manual_retry_count).toBe(1);
    });

    it('rejects a non-UUID with 400 INVALID_JOB_ID', async () => {
      const res = await retry('not-a-uuid');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_JOB_ID');
    });

    it('returns 404 JOB_NOT_FOUND for an unknown job', async () => {
      const res = await retry(randomUUID());
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('JOB_NOT_FOUND');
    });

    it.each([
      { status: 'COMPLETED' as const, errorCode: null },
      { status: 'FAILED' as const, errorCode: 'AI_REJECTED', failedStage: 'EXTRACTION' as const },
      {
        status: 'FAILED' as const,
        errorCode: 'VENDOR_REJECTED',
        failedStage: 'SUBMISSION' as const,
      },
    ])('returns 409 JOB_NOT_RETRYABLE for $status / $errorCode', async (values) => {
      const id = await seed(values);
      const res = await retry(id);
      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        error: {
          code: 'JOB_NOT_RETRYABLE',
          message: 'The job cannot be retried in its current state.',
        },
      });
      const get = await request(api.app.getHttpServer()).get(`${URL}/${id}`);
      expect(get.body.retryable).toBe(false);
    });
  });

  describe('with Redis down', () => {
    it('puts the job back to FAILED with QUEUE_UNAVAILABLE, keeps its stage, returns 503', async () => {
      const api = await startApi({
        REDIS_HOST: '127.0.0.1',
        REDIS_PORT: String(await closedPort()),
        ENQUEUE_TIMEOUT_MS: '300',
      });
      const id = await insertJob(api, {
        failedStage: 'SUBMISSION',
        errorCode: 'VENDOR_UNAVAILABLE',
      });
      try {
        const res = await request(api.app.getHttpServer()).post(`${URL}/${id}/retry`);

        expect(res.status).toBe(503);
        expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
        const [row]: Record<string, unknown>[] = await api.db.query(
          'SELECT status, failed_stage, error_code, manual_retry_count FROM document_jobs WHERE id = ?',
          [id],
        );
        expect(row).toEqual({
          status: 'FAILED',
          failed_stage: 'SUBMISSION',
          error_code: 'QUEUE_UNAVAILABLE',
          manual_retry_count: 1,
        });
      } finally {
        await api.db.query('DELETE FROM document_jobs WHERE id = ?', [id]);
        await api.close();
      }
    });
  });
});
