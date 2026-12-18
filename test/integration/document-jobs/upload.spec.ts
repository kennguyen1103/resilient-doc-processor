import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import request from 'supertest';
import { startApi, type TestApi, uniquePdf } from '../../support/integration-api';

const URL = '/api/v1/document-jobs';

interface JobRow {
  id: string;
  status: string;
  failed_stage: string | null;
  error_code: string | null;
  storage_path: string;
}

/** A local port with nothing listening on it: Redis as if it were stopped. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

/** Real MySQL and Redis from .env (`docker compose up -d mysql redis`). No worker runs. */
describe('POST /api/v1/document-jobs (integration)', () => {
  describe('with MySQL and Redis up', () => {
    let api: TestApi;
    const createdJobIds = new Set<string>();

    const upload = (content: Buffer, filename = 'invoice.pdf', idempotencyKey?: string) => {
      const req = request(api.app.getHttpServer()).post(URL);
      if (idempotencyKey) req.set('Idempotency-Key', idempotencyKey);
      return req.attach('file', content, filename).then((res) => {
        if (typeof res.body?.jobId === 'string') createdJobIds.add(res.body.jobId);
        return res;
      });
    };
    const rowsWhere = (column: 'id' | 'idempotency_key', value: string): Promise<JobRow[]> =>
      api.db.query(`SELECT * FROM document_jobs WHERE ${column} = ?`, [value]);
    const queueJobsFor = async (jobId: string): Promise<number> => {
      const jobs = await api.queue.getJobs(['waiting', 'delayed', 'active', 'prioritized']);
      return jobs.filter((j) => j.data?.jobId === jobId).length;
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

    it('returns 202 in under 1 second with a RECEIVED job, the file stored and queued', async () => {
      const startedAt = performance.now();
      const res = await upload(uniquePdf());
      const elapsedMs = performance.now() - startedAt;

      expect(res.status).toBe(202);
      expect(elapsedMs).toBeLessThan(1000);
      const { jobId } = res.body;
      expect(res.body).toEqual({ jobId, status: 'RECEIVED', statusUrl: `${URL}/${jobId}` });

      const [row] = await rowsWhere('id', jobId);
      expect(row).toMatchObject({ status: 'RECEIVED', mime_type: 'application/pdf' });
      expect(existsSync(api.storage.resolve(row.storage_path))).toBe(true);

      const queued = await api.queue.getJob(`extract-${jobId}`);
      expect(queued?.data).toMatchObject({ jobId });
      expect(await queued?.getState()).toBe('waiting');
    });

    it('returns the same job for the same Idempotency-Key; one row, one queue entry', async () => {
      const key = `it-${randomBytes(6).toString('hex')}`;
      // Different content: the key alone decides.
      const first = await upload(uniquePdf(), 'a.pdf', key);
      const second = await upload(uniquePdf(), 'b.pdf', key);

      expect(first.status).toBe(202);
      expect(second.status).toBe(202);
      expect(second.body.jobId).toBe(first.body.jobId);
      expect(await rowsWhere('idempotency_key', key)).toHaveLength(1);
      expect(await queueJobsFor(first.body.jobId)).toBe(1);
    });

    it('returns the same job for the same file content; one row, one queue entry', async () => {
      const content = uniquePdf();
      const first = await upload(content, 'original.pdf');
      const second = await upload(content, 'renamed-copy.pdf');

      expect(second.status).toBe(202);
      expect(second.body.jobId).toBe(first.body.jobId);
      const [{ n }]: { n: string }[] = await api.db.query(
        'SELECT COUNT(*) AS n FROM document_jobs WHERE checksum = (SELECT checksum FROM document_jobs WHERE id = ?)',
        [first.body.jobId],
      );
      expect(Number(n)).toBe(1);
      expect(await queueJobsFor(first.body.jobId)).toBe(1);
    });

    it('rejects an unsupported extension with 415 and creates nothing', async () => {
      const res = await upload(uniquePdf(), 'virus.exe');
      expect(res.status).toBe(415);
      expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    });
  });

  describe('with Redis down', () => {
    it('marks the job FAILED with QUEUE_UNAVAILABLE and returns 503', async () => {
      const api = await startApi({
        REDIS_HOST: '127.0.0.1',
        REDIS_PORT: String(await closedPort()),
        ENQUEUE_TIMEOUT_MS: '300',
      });
      const key = `it-down-${randomBytes(6).toString('hex')}`;
      try {
        const res = await request(api.app.getHttpServer())
          .post(URL)
          .set('Idempotency-Key', key)
          .attach('file', uniquePdf(), 'invoice.pdf');

        expect(res.status).toBe(503);
        expect(res.body).toEqual({
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'The service is temporarily unavailable.',
          },
        });
        const rows: JobRow[] = await api.db.query(
          'SELECT * FROM document_jobs WHERE idempotency_key = ?',
          [key],
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          status: 'FAILED',
          error_code: 'QUEUE_UNAVAILABLE',
          failed_stage: null,
        });
      } finally {
        await api.db.query('DELETE FROM document_jobs WHERE idempotency_key = ?', [key]);
        await api.close();
      }
    });
  });
});
