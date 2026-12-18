import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ApiModule } from '../../../src/app/api.module';
import { configureHttpApp } from '../../../src/common/http/configure-http-app';
import { LOGGER } from '../../../src/common/logging/logger';
import { HEALTH_REDIS } from '../../../src/health/health-redis';
import { createCapturingLogger } from '../../support/log-capture';
import { stubHealthRedis, testConfig, withTestInfrastructure } from '../../support/test-config';

const UPSTREAM_TEXT = 'connect ECONNREFUSED 10.0.0.7:6379 secret-host';

describe('GET /health', () => {
  let app: INestApplication;
  const redis = stubHealthRedis();
  let query: jest.SpyInstance;
  const capture = createCapturingLogger('api');

  beforeAll(async () => {
    const config = testConfig({ HEALTH_CHECK_TIMEOUT_MS: '50' });
    const moduleRef = await withTestInfrastructure(
      Test.createTestingModule({ imports: [ApiModule] }),
      config,
    )
      .overrideProvider(HEALTH_REDIS)
      .useValue(redis)
      .overrideProvider(LOGGER)
      .useValue(capture.logger)
      .compile();
    // The DataSource is never initialized; only its query() is replaced.
    query = jest.spyOn(moduleRef.get<DataSource>(getDataSourceToken()), 'query');
    app = moduleRef.createNestApplication({ logger: false });
    configureHttpApp(app);
    await app.init();
  });

  beforeEach(() => {
    query.mockReset().mockResolvedValue([{ 1: 1 }]);
    redis.ping.mockReset().mockResolvedValue('PONG');
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 200 when MySQL and Redis are up', async () => {
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', checks: { mysql: 'up', redis: 'up' } });
    expect(query).toHaveBeenCalledWith('SELECT 1');
    expect(redis.ping).toHaveBeenCalled();
  });

  it('returns 503 naming Redis when PING fails', async () => {
    redis.ping.mockRejectedValue(Object.assign(new Error(UPSTREAM_TEXT), { code: 'ECONNREFUSED' }));
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'error', checks: { mysql: 'up', redis: 'down' } });
  });

  it('returns 503 naming MySQL when SELECT 1 fails', async () => {
    query.mockRejectedValue(new Error(UPSTREAM_TEXT));
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'error', checks: { mysql: 'down', redis: 'up' } });
  });

  it('counts a check that does not answer within the timeout as down', async () => {
    redis.ping.mockReturnValue(new Promise<string>(() => undefined));
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(503);
    expect(res.body.checks).toEqual({ mysql: 'up', redis: 'down' });
  });

  it('never returns or logs the upstream error text', async () => {
    redis.ping.mockRejectedValue(Object.assign(new Error(UPSTREAM_TEXT), { code: 'ECONNREFUSED' }));
    query.mockRejectedValue(new Error(UPSTREAM_TEXT));
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.text).not.toContain('ECONNREFUSED');
    expect(res.text).not.toContain('secret-host');
    expect(capture.raw()).not.toContain('secret-host');
    expect(capture.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          msg: 'health check failed',
          dependency: 'redis',
          errorCode: 'ECONNREFUSED',
        }),
        expect.objectContaining({
          msg: 'health check failed',
          dependency: 'mysql',
          errorCode: 'Error',
        }),
      ]),
    );
  });
});
