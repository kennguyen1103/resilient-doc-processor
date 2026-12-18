import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiModule } from '../../../src/app/api.module';
import { AppError } from '../../../src/common/errors/app-error';
import { configureHttpApp } from '../../../src/common/http/configure-http-app';
import { LOGGER } from '../../../src/common/logging/logger';
import { DocumentJobsService } from '../../../src/document-jobs/document-jobs.service';
import { DocumentJob } from '../../../src/document-jobs/entities/document-job.entity';
import { createCapturingLogger } from '../../support/log-capture';
import { testConfig, withTestInfrastructure } from '../../support/test-config';

const URL = '/api/v1/document-jobs';
const JOB_ID = '22222222-2222-4222-8222-222222222222';
const MAX_BYTES = 1024;
const PDF = Buffer.from('%PDF-1.7\n% test document\n');
/** Windows executable header. */
const EXE = Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1');

describe('POST /api/v1/document-jobs', () => {
  let app: INestApplication;
  const createJob = jest.fn();
  const getJob = jest.fn();
  const retryJob = jest.fn();

  beforeAll(async () => {
    const moduleRef = await withTestInfrastructure(
      Test.createTestingModule({ imports: [ApiModule] }),
      testConfig({ MAX_UPLOAD_BYTES: String(MAX_BYTES) }),
    )
      .overrideProvider(DocumentJobsService)
      .useValue({ createJob, getJob, retryJob })
      .overrideProvider(LOGGER)
      .useValue(createCapturingLogger('api').logger)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureHttpApp(app);
    await app.init();
  });

  afterAll(() => app.close());

  beforeEach(() => {
    createJob.mockReset().mockResolvedValue({
      job: Object.assign(new DocumentJob(), { id: JOB_ID, status: 'RECEIVED' }),
      replayed: false,
    });
  });

  const post = () => request(app.getHttpServer()).post(URL);

  it('returns 202 with the job ID, status and status URL', async () => {
    const res = await post()
      .set('Idempotency-Key', 'order-42:v1')
      .attach('file', PDF, { filename: 'invoice.PDF', contentType: 'application/octet-stream' });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({
      jobId: JOB_ID,
      status: 'RECEIVED',
      statusUrl: `${URL}/${JOB_ID}`,
    });
    expect(createJob).toHaveBeenCalledWith({
      content: PDF,
      originalName: 'invoice.PDF',
      fileType: { mimeType: 'application/pdf', extension: 'pdf' },
      idempotencyKey: 'order-42:v1',
    });
  });

  it('returns the existing job and its current status on a replay', async () => {
    createJob.mockResolvedValue({
      job: Object.assign(new DocumentJob(), { id: JOB_ID, status: 'COMPLETED' }),
      replayed: true,
    });
    const res = await post().attach('file', PDF, 'invoice.pdf');
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ jobId: JOB_ID, status: 'COMPLETED' });
  });

  it('accepts PNG and JPEG names', async () => {
    for (const [filename, mimeType] of [
      ['scan.png', 'image/png'],
      ['photo.jpeg', 'image/jpeg'],
    ]) {
      const res = await post().attach('file', PDF, filename);
      expect(res.status).toBe(202);
      expect(createJob).toHaveBeenLastCalledWith(
        expect.objectContaining({ fileType: expect.objectContaining({ mimeType }) }),
      );
    }
  });

  it('rejects a multipart request without a file with 400 FILE_REQUIRED', async () => {
    const res = await post()
      .set('Content-Type', 'multipart/form-data; boundary=x')
      .send('--x--\r\n');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('FILE_REQUIRED');
    expect(createJob).not.toHaveBeenCalled();
  });

  it('rejects a non-multipart request with 400 FILE_REQUIRED', async () => {
    const res = await post().send({ file: 'not a file' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('FILE_REQUIRED');
  });

  it('rejects a file over MAX_UPLOAD_BYTES with 413 FILE_TOO_LARGE', async () => {
    const res = await post().attach('file', Buffer.alloc(MAX_BYTES + 1, 0x41), 'big.pdf');
    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      error: { code: 'FILE_TOO_LARGE', message: 'The file exceeds the maximum upload size.' },
    });
    expect(createJob).not.toHaveBeenCalled();
  });

  it('accepts a file of exactly MAX_UPLOAD_BYTES', async () => {
    const res = await post().attach('file', Buffer.alloc(MAX_BYTES, 0x41), 'edge.pdf');
    expect(res.status).toBe(202);
  });

  it.each(['virus.exe', 'notes.txt', 'invoice.pdf.exe', 'noextension'])(
    'rejects %s with 415 UNSUPPORTED_MEDIA_TYPE',
    async (filename) => {
      const res = await post().attach('file', EXE, { filename, contentType: 'application/pdf' });
      expect(res.status).toBe(415);
      expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
      expect(createJob).not.toHaveBeenCalled();
    },
  );

  it.each(['has space', 'x'.repeat(129), 'semi;colon'])(
    'rejects Idempotency-Key %p with 400 INVALID_IDEMPOTENCY_KEY',
    async (key) => {
      const res = await post().set('Idempotency-Key', key).attach('file', PDF, 'invoice.pdf');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_IDEMPOTENCY_KEY');
      expect(createJob).not.toHaveBeenCalled();
    },
  );

  it('rejects a file sent in another field with 400 BAD_REQUEST', async () => {
    const res = await post().attach('document', PDF, 'invoice.pdf');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('returns 503 SERVICE_UNAVAILABLE without upstream text when the queue is down', async () => {
    createJob.mockRejectedValue(
      new AppError('SERVICE_UNAVAILABLE', 503, { cause: new Error('ECONNREFUSED redis:6379') }),
    );
    const res = await post().attach('file', PDF, 'invoice.pdf');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      error: { code: 'SERVICE_UNAVAILABLE', message: 'The service is temporarily unavailable.' },
    });
    expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');
  });

  describe('GET /api/v1/document-jobs/:jobId', () => {
    const get = (id: string) => request(app.getHttpServer()).get(`${URL}/${id}`);

    beforeEach(() => {
      getJob.mockReset().mockResolvedValue(
        Object.assign(new DocumentJob(), {
          id: JOB_ID,
          status: 'COMPLETED',
          createdAt: new Date('2026-12-18T10:00:00.000Z'),
          updatedAt: new Date('2026-12-18T10:02:00.000Z'),
          attemptCount: 1,
          nextRetryAt: null,
          failedStage: null,
          errorCode: null,
          errorMessage: null,
          extractionResult: { invoiceNumber: 'INV-1' },
          vendorReference: 'VND-9',
        }),
      );
    });

    it('returns 200 with the job status', async () => {
      const res = await get(JOB_ID);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        jobId: JOB_ID,
        status: 'COMPLETED',
        createdAt: '2026-12-18T10:00:00.000Z',
        updatedAt: '2026-12-18T10:02:00.000Z',
        attemptCount: 1,
        nextRetryAt: null,
        failedStage: null,
        error: null,
        extraction: { invoiceNumber: 'INV-1' },
        vendorReference: 'VND-9',
        retryable: false,
      });
      expect(getJob).toHaveBeenCalledWith(JOB_ID);
    });

    it('accepts an uppercase UUID and looks it up lowercased', async () => {
      const res = await get('ABCDEF12-3456-4789-8ABC-DEF012345678');
      expect(res.status).toBe(200);
      expect(getJob).toHaveBeenCalledWith('abcdef12-3456-4789-8abc-def012345678');
    });

    it.each(['not-a-uuid', '123', `${JOB_ID}x`, `${JOB_ID.slice(0, -1)}g`])(
      'rejects %p with 400 INVALID_JOB_ID',
      async (id) => {
        const res = await get(id);
        expect(res.status).toBe(400);
        expect(res.body).toEqual({
          error: { code: 'INVALID_JOB_ID', message: 'The job ID must be a UUID.' },
        });
        expect(getJob).not.toHaveBeenCalled();
      },
    );

    it('returns 404 JOB_NOT_FOUND for an unknown job', async () => {
      getJob.mockRejectedValue(new AppError('JOB_NOT_FOUND', 404));
      const res = await get(JOB_ID);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: { code: 'JOB_NOT_FOUND', message: 'No job exists with this ID.' },
      });
    });
  });

  describe('POST /api/v1/document-jobs/:jobId/retry', () => {
    const retry = (id: string) => request(app.getHttpServer()).post(`${URL}/${id}/retry`);

    beforeEach(() => {
      retryJob.mockReset().mockResolvedValue(
        Object.assign(new DocumentJob(), {
          id: JOB_ID,
          status: 'EXTRACTED',
          createdAt: new Date('2026-12-18T10:00:00.000Z'),
          updatedAt: new Date('2026-12-18T10:05:00.000Z'),
          attemptCount: 0,
          nextRetryAt: null,
          failedStage: null,
          errorCode: null,
          errorMessage: null,
          extractionResult: { invoiceNumber: 'INV-1' },
          vendorReference: null,
        }),
      );
    });

    it('returns 202 with the job in its new status, the same body as GET', async () => {
      const res = await retry(JOB_ID.toUpperCase());
      expect(res.status).toBe(202);
      expect(res.body).toEqual({
        jobId: JOB_ID,
        status: 'EXTRACTED',
        createdAt: '2026-12-18T10:00:00.000Z',
        updatedAt: '2026-12-18T10:05:00.000Z',
        attemptCount: 0,
        nextRetryAt: null,
        failedStage: null,
        error: null,
        extraction: { invoiceNumber: 'INV-1' },
        vendorReference: null,
        retryable: false,
      });
      expect(retryJob).toHaveBeenCalledWith(JOB_ID);
    });

    it('rejects a non-UUID with 400 INVALID_JOB_ID', async () => {
      const res = await retry('not-a-uuid');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_JOB_ID');
      expect(retryJob).not.toHaveBeenCalled();
    });

    it.each([
      [404, 'JOB_NOT_FOUND', 'No job exists with this ID.'],
      [409, 'JOB_NOT_RETRYABLE', 'The job cannot be retried in its current state.'],
      [503, 'SERVICE_UNAVAILABLE', 'The service is temporarily unavailable.'],
    ] as const)('maps %s %s with its safe message', async (status, code, message) => {
      retryJob.mockRejectedValue(new AppError(code, status));
      const res = await retry(JOB_ID);
      expect(res.status).toBe(status);
      expect(res.body).toEqual({ error: { code, message } });
    });
  });
});
