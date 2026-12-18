import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import request from 'supertest';
import { startApi, type TestApi, uniquePdf } from '../../support/integration-api';

const URL = '/api/v1/document-jobs';

/**
 * Real MySQL and Redis. Workers arrive in T14/T17, so the row is moved through the stages with
 * SQL, the way the processors will, and the endpoint is read after each step.
 */
describe('GET /api/v1/document-jobs/:jobId (integration)', () => {
  let api: TestApi;
  const createdJobIds = new Set<string>();

  const upload = async (): Promise<string> => {
    const res = await request(api.app.getHttpServer())
      .post(URL)
      .attach('file', uniquePdf(), 'invoice.pdf');
    expect(res.status).toBe(202);
    createdJobIds.add(res.body.jobId);
    return res.body.jobId;
  };
  const getStatus = (jobId: string) => request(api.app.getHttpServer()).get(`${URL}/${jobId}`);
  const setRow = async (jobId: string, values: Record<string, unknown>): Promise<void> => {
    // Keeps updated_at (ms precision) strictly increasing between steps.
    await sleep(5);
    const columns = Object.keys(values);
    await api.db.query(
      `UPDATE document_jobs SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
      [...columns.map((c) => values[c]), jobId],
    );
  };

  beforeAll(async () => {
    api = await startApi();
  });

  afterAll(async () => {
    for (const id of createdJobIds) {
      await api.queue.remove(`extract-${id}`);
      await api.db.query('DELETE FROM document_jobs WHERE id = ?', [id]);
    }
    await api.close();
  });

  it('reflects each stage while the job moves through the pipeline', async () => {
    const jobId = await upload();
    const extraction = { invoiceNumber: 'INV-1', total: 42 };
    const retryAt = new Date('2030-01-01T00:00:00.000Z');

    const received = await getStatus(jobId);
    expect(received.status).toBe(200);
    expect(received.body).toEqual({
      jobId,
      status: 'RECEIVED',
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      attemptCount: 0,
      nextRetryAt: null,
      failedStage: null,
      error: null,
      extraction: null,
      vendorReference: null,
      retryable: false,
    });

    const steps: { values: Record<string, unknown>; expected: Record<string, unknown> }[] = [
      {
        values: { status: 'EXTRACTING', attempt_count: 2, next_retry_at: retryAt },
        expected: {
          status: 'EXTRACTING',
          attemptCount: 2,
          nextRetryAt: retryAt.toISOString(),
          extraction: null,
        },
      },
      {
        values: {
          status: 'EXTRACTED',
          next_retry_at: null,
          extraction_result: JSON.stringify(extraction),
        },
        expected: { status: 'EXTRACTED', nextRetryAt: null, extraction, vendorReference: null },
      },
      {
        values: { status: 'SUBMITTING' },
        expected: { status: 'SUBMITTING', extraction, vendorReference: null },
      },
      {
        values: { status: 'COMPLETED', vendor_reference: 'VND-9' },
        expected: { status: 'COMPLETED', extraction, vendorReference: 'VND-9', error: null },
      },
    ];

    let previousUpdatedAt = received.body.updatedAt as string;
    for (const { values, expected } of steps) {
      await setRow(jobId, values);
      const res = await getStatus(jobId);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ jobId, createdAt: received.body.createdAt, ...expected });
      expect(Date.parse(res.body.updatedAt)).toBeGreaterThan(Date.parse(previousUpdatedAt));
      previousUpdatedAt = res.body.updatedAt;
    }
  });

  it('returns a failed job with the safe message, never the stored text', async () => {
    const jobId = await upload();
    await setRow(jobId, {
      status: 'FAILED',
      failed_stage: 'EXTRACTION',
      error_code: 'QUEUE_UNAVAILABLE',
      error_message: 'ECONNREFUSED redis:6379',
    });

    const res = await getStatus(jobId);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'FAILED',
      failedStage: 'EXTRACTION',
      error: {
        code: 'QUEUE_UNAVAILABLE',
        message: 'The job could not be queued for processing. Retry the job later.',
      },
      extraction: null,
      retryable: true,
    });
    expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');
  });

  it('returns 404 JOB_NOT_FOUND for an unknown job', async () => {
    const res = await getStatus(randomUUID());
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('JOB_NOT_FOUND');
  });

  it('returns 400 INVALID_JOB_ID for an ID that is not a UUID', async () => {
    const res = await getStatus('abc');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JOB_ID');
  });
});
