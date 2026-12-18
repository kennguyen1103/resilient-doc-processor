import { getQueueToken } from '@nestjs/bullmq';
import type { TestingModuleBuilder } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AppConfig, loadConfig } from '../../src/config/app-config';
import { buildDataSourceOptions } from '../../src/database/database-options';
import { HEALTH_REDIS, type HealthRedisClient } from '../../src/health/health-redis';
import { QUEUE_NAMES } from '../../src/queue/queue-names';

/** A Redis stub for the health check that answers PONG; tests can replace `ping`. */
export function stubHealthRedis(): jest.Mocked<HealthRedisClient> {
  return { ping: jest.fn().mockResolvedValue('PONG'), disconnect: jest.fn() };
}

/** A valid config for unit tests, independent of the developer's environment. */
export function testConfig(env: NodeJS.ProcessEnv = {}): AppConfig {
  return loadConfig({ NODE_ENV: 'test', DB_PASSWORD: 'test-db-password', ...env });
}

/**
 * Replaces the config with `testConfig()`, the TypeORM DataSource with one that is never
 * initialized, the BullMQ queues with inert stubs and the health Redis client with
 * `stubHealthRedis()`, so a root module compiles in unit tests without MySQL or Redis.
 */
export function withTestInfrastructure(
  builder: TestingModuleBuilder,
  config: AppConfig = testConfig(),
): TestingModuleBuilder {
  let result = builder
    .overrideProvider(AppConfig)
    .useValue(config)
    .overrideProvider(getDataSourceToken())
    .useValue(new DataSource(buildDataSourceOptions(config)))
    .overrideProvider(HEALTH_REDIS)
    .useValue(stubHealthRedis());
  for (const name of QUEUE_NAMES) {
    result = result
      .overrideProvider(getQueueToken(name))
      .useValue({ name, add: jest.fn(), close: jest.fn() });
  }
  return result;
}
