import type { TestingModuleBuilder } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AppConfig, loadConfig } from '../../src/config/app-config';
import { buildDataSourceOptions } from '../../src/database/database-options';

/** A valid config for unit tests, independent of the developer's environment. */
export function testConfig(env: NodeJS.ProcessEnv = {}): AppConfig {
  return loadConfig({ NODE_ENV: 'test', DB_PASSWORD: 'test-db-password', ...env });
}

/**
 * Replaces the config with `testConfig()` and the TypeORM DataSource with one that is never
 * initialized, so a root module compiles in unit tests without MySQL.
 */
export function withTestInfrastructure(
  builder: TestingModuleBuilder,
  config: AppConfig = testConfig(),
): TestingModuleBuilder {
  return builder
    .overrideProvider(AppConfig)
    .useValue(config)
    .overrideProvider(getDataSourceToken())
    .useValue(new DataSource(buildDataSourceOptions(config)));
}
