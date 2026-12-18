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

  beforeAll(async () => {
    const moduleRef = await withTestInfrastructure(
      Test.createTestingModule({ imports: [ApiModule] }),
      testConfig({ MAX_UPLOAD_BYTES: String(MAX_BYTES) }),
    )
      .overrideProvider(DocumentJobsService)
      .useValue({ createJob })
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
});
