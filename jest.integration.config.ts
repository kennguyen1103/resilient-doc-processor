import type { Config } from 'jest';

const config: Config = {
  rootDir: '.',
  testEnvironment: 'node',
  // A path pattern instead of `roots`, so the run works before test/integration/ exists.
  testRegex: 'test/integration/.*\\.spec\\.ts$',
  transform: { '^.+\\.ts$': 'ts-jest' },
  moduleFileExtensions: ['ts', 'js', 'json'],
  setupFiles: ['<rootDir>/test/integration/setup-env.ts'],
  testTimeout: 30_000,
};

export default config;
