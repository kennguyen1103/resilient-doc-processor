import { Controller, Get, Inject, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  type CorrelatedJobData,
  runInJobContext,
  withCorrelationId,
} from '../../../src/common/correlation/job-correlation';
import { configureHttpApp } from '../../../src/common/http/configure-http-app';
import { LOGGER, type AppLogger } from '../../../src/common/logging/logger';
import { createCapturingLogger } from '../../support/log-capture';

type JobData = { jobId: string } & CorrelatedJobData;

/** Stands in for a queue: the API side "enqueues" job data here. */
const enqueued: JobData[] = [];

@Controller('jobs')
class EnqueueController {
  constructor(@Inject(LOGGER) private readonly logger: AppLogger) {}

  @Get('create')
  async create(): Promise<{ ok: true }> {
    await Promise.resolve(); // cross an async boundary, as a real handler would
    this.logger.info({ jobId: 'job-1' }, 'job created');
    enqueued.push(withCorrelationId({ jobId: 'job-1' }));
    return { ok: true };
  }
}

describe('correlation ID', () => {
  let app: INestApplication;
  let api: ReturnType<typeof createCapturingLogger>;

  beforeEach(async () => {
    enqueued.length = 0;
    api = createCapturingLogger('api');
    const moduleRef = await Test.createTestingModule({
      controllers: [EnqueueController],
      providers: [{ provide: LOGGER, useValue: api.logger }],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureHttpApp(app);
    await app.init();
  });

  afterEach(() => app.close());

  it('is shared by the API log lines and the worker log lines of one request', async () => {
    const res = await request(app.getHttpServer())
      .get('/jobs/create')
      .set('X-Request-Id', 'abc-123');
    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBe('abc-123');

    // Worker side: a processor receives the job data from the queue.
    const worker = createCapturingLogger('worker');
    const [data] = enqueued;
    expect(data).toEqual({ jobId: 'job-1', correlationId: 'abc-123' });
    await runInJobContext(data, async () => {
      await Promise.resolve();
      worker.logger.info({ jobId: data.jobId }, 'extraction started');
    });

    const apiLines = api.lines;
    expect(apiLines.find((l) => l.msg === 'job created')).toMatchObject({
      correlationId: 'abc-123',
      service: 'api',
    });
    expect(apiLines.find((l) => l.msg === 'request completed')).toMatchObject({
      correlationId: 'abc-123',
      req: { method: 'GET', url: '/jobs/create' },
      res: { statusCode: 200 },
    });
    expect(worker.lines).toEqual([
      expect.objectContaining({ correlationId: 'abc-123', service: 'worker' }),
    ]);
  });

  it('generates an ID when the header is missing', async () => {
    const res = await request(app.getHttpServer()).get('/jobs/create');

    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(enqueued[0].correlationId).toBe(res.headers['x-request-id']);
  });

  it.each([['a'.repeat(129)], ['bad id with spaces'], ['<script>']])(
    'replaces an invalid header value (%s)',
    async (value) => {
      const res = await request(app.getHttpServer()).get('/jobs/create').set('X-Request-Id', value);

      expect(res.headers['x-request-id']).not.toBe(value);
      expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    },
  );

  it('never logs request headers', async () => {
    await request(app.getHttpServer())
      .get('/jobs/create')
      .set('Authorization', 'Bearer secret-token')
      .set('x-goog-api-key', 'secret-key');

    expect(api.raw()).not.toContain('secret-token');
    expect(api.raw()).not.toContain('secret-key');
  });
});
