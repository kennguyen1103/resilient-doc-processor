import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiModule } from '../../../src/app/api.module';
import { configureHttpApp } from '../../../src/common/http/configure-http-app';
import { LOGGER } from '../../../src/common/logging/logger';
import { createCapturingLogger } from '../../support/log-capture';
import { withTestInfrastructure } from '../../support/test-config';

describe('GET /health', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await withTestInfrastructure(
      Test.createTestingModule({ imports: [ApiModule] }),
    )
      .overrideProvider(LOGGER)
      .useValue(createCapturingLogger('api').logger)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureHttpApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 200 with status ok', async () => {
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
