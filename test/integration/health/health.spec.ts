import { createServer } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiModule } from '../../../src/app/api.module';
import { configureHttpApp } from '../../../src/common/http/configure-http-app';
import { LOGGER } from '../../../src/common/logging/logger';
import { AppConfig, loadConfig } from '../../../src/config/app-config';
import { createCapturingLogger } from '../../support/log-capture';

/** A local port with nothing listening on it: Redis as if it were stopped. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

async function startApi(env: NodeJS.ProcessEnv = {}): Promise<INestApplication> {
  const config = loadConfig({ ...process.env, NODE_ENV: 'test', ...env });
  const moduleRef = await Test.createTestingModule({ imports: [ApiModule] })
    .overrideProvider(AppConfig)
    .useValue(config)
    .overrideProvider(LOGGER)
    .useValue(createCapturingLogger('api').logger)
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureHttpApp(app);
  await app.init();
  return app;
}

/** Real MySQL and Redis from .env (`docker compose up -d mysql redis`). */
describe('GET /health (integration)', () => {
  it('returns 200 when MySQL and Redis are reachable', async () => {
    const app = await startApi();
    try {
      // The health Redis client connects in the background after startup.
      let res = await request(app.getHttpServer()).get('/health');
      for (let i = 0; i < 20 && res.status !== 200; i++) {
        await new Promise((r) => setTimeout(r, 100));
        res = await request(app.getHttpServer()).get('/health');
      }
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ok', checks: { mysql: 'up', redis: 'up' } });
    } finally {
      await app.close();
    }
  });

  it('returns 503 naming Redis when Redis is down', async () => {
    const app = await startApi({ REDIS_HOST: '127.0.0.1', REDIS_PORT: String(await closedPort()) });
    try {
      const res = await request(app.getHttpServer()).get('/health');
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: 'error', checks: { mysql: 'up', redis: 'down' } });
    } finally {
      await app.close();
    }
  });
});
