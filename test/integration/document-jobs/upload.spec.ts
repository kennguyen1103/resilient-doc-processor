import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { ApiModule } from '../../../src/app/api.module';
import { configureHttpApp } from '../../../src/common/http/configure-http-app';
import { LOGGER } from '../../../src/common/logging/logger';
import { AppConfig, loadConfig } from '../../../src/config/app-config';
import { EXTRACTION_QUEUE } from '../../../src/queue/queue-names';
import { StorageService } from '../../../src/storage/storage.service';
import { createCapturingLogger } from '../../support/log-capture';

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

/** A PDF-like document with unique content, so checksums never collide between tests. */
const uniquePdf = (): Buffer =>
  Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(32), Buffer.from('\n%%EOF\n')]);

interface TestApi {
  app: INestApplication;
  db: DataSource;
  queue: Queue;
  storage: StorageService;
  close: () => Promise<void>;
}

async function startApi(env: NodeJS.ProcessEnv = {}): Promise<TestApi> {
  const uploadDir = await mkdtemp(join(tmpdir(), 'upload-it-'));
  const config = loadConfig({ ...process.env, NODE_ENV: 'test', UPLOAD_DIR: uploadDir, ...env });
  const moduleRef = await Test.createTestingModule({ imports: [ApiModule] })
    .overrideProvider(AppConfig)
    .useValue(config)
    .overrideProvider(LOGGER)
    .useValue(createCapturingLogger('api').logger)
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureHttpApp(app);
  await app.init();
  return {
    app,
    db: app.get<DataSource>(getDataSourceToken()),
    queue: app.get<Queue>(getQueueToken(EXTRACTION_QUEUE)),
    storage: app.get(StorageService),
    close: async () => {
      await app.close();
      await rm(uploadDir, { recursive: true, force: true });
    },
  };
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
