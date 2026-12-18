import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getQueueToken, getSharedConfigToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type { DataSource } from 'typeorm';
import { ApiModule } from '../../src/app/api.module';
import { configureHttpApp } from '../../src/common/http/configure-http-app';
import { LOGGER } from '../../src/common/logging/logger';
import { AppConfig, loadConfig } from '../../src/config/app-config';
import { EXTRACTION_QUEUE, SUBMISSION_QUEUE } from '../../src/queue/queue-names';
import { buildQueueOptions } from '../../src/queue/queue-options';
import { StorageService } from '../../src/storage/storage.service';
import { createCapturingLogger } from './log-capture';

/** A PDF-like document with unique content, so checksums never collide between tests. */
export const uniquePdf = (): Buffer =>
  Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(32), Buffer.from('\n%%EOF\n')]);

export interface TestApi {
  app: INestApplication;
  db: DataSource;
  queue: Queue;
  submissionQueue: Queue;
  storage: StorageService;
  close: () => Promise<void>;
}

export interface TestApiOptions {
  /** BullMQ prefix, e.g. a test worker's, so the API enqueues where that worker consumes. */
  queuePrefix?: string;
}

/**
 * The API module on real MySQL and Redis from .env (`docker compose up -d mysql redis`), with
 * uploads in a temporary directory. No worker runs.
 */
export async function startApi(
  env: NodeJS.ProcessEnv = {},
  options: TestApiOptions = {},
): Promise<TestApi> {
  const uploadDir = await mkdtemp(join(tmpdir(), 'upload-it-'));
  const config = loadConfig({ ...process.env, NODE_ENV: 'test', UPLOAD_DIR: uploadDir, ...env });
  let builder = Test.createTestingModule({ imports: [ApiModule] })
    .overrideProvider(AppConfig)
    .useValue(config)
    .overrideProvider(LOGGER)
    .useValue(createCapturingLogger('api').logger);
  if (options.queuePrefix) {
    builder = builder
      .overrideProvider(getSharedConfigToken())
      .useValue({ ...buildQueueOptions(config), prefix: options.queuePrefix });
  }
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureHttpApp(app);
  await app.init();
  return {
    app,
    db: app.get<DataSource>(getDataSourceToken()),
    queue: app.get<Queue>(getQueueToken(EXTRACTION_QUEUE)),
    submissionQueue: app.get<Queue>(getQueueToken(SUBMISSION_QUEUE)),
    storage: app.get(StorageService),
    close: async () => {
      await app.close();
      await rm(uploadDir, { recursive: true, force: true });
    },
  };
}
