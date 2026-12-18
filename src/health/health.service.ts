import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { LOGGER, type AppLogger } from '../common/logging/logger';
import { AppConfig } from '../config/app-config';
import { HEALTH_REDIS, type HealthRedisClient } from './health-redis';

export type DependencyState = 'up' | 'down';
export type Dependency = 'mysql' | 'redis';

export interface HealthReport {
  status: 'ok' | 'error';
  checks: Record<Dependency, DependencyState>;
}

class HealthCheckTimeoutError extends Error {
  readonly code = 'HEALTH_CHECK_TIMEOUT';
}

/** Checks MySQL (`SELECT 1`) and Redis (`PING`) in parallel, each with a timeout. */
@Injectable()
export class HealthService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(HEALTH_REDIS) private readonly redis: HealthRedisClient,
    @Inject(LOGGER) private readonly logger: AppLogger,
    private readonly config: AppConfig,
  ) {}

  async check(): Promise<HealthReport> {
    const [mysql, redis] = await Promise.all([
      this.probe('mysql', () => this.dataSource.query('SELECT 1')),
      this.probe('redis', () => this.redis.ping()),
    ]);
    const checks = { mysql, redis };
    const allUp = Object.values(checks).every((state) => state === 'up');
    return { status: allUp ? 'ok' : 'error', checks };
  }

  private async probe(
    dependency: Dependency,
    run: () => Promise<unknown>,
  ): Promise<DependencyState> {
    try {
      await this.withTimeout(run());
      return 'up';
    } catch (error) {
      // Only the dependency and an error code: no upstream message, host or credentials.
      this.logger.warn({ dependency, errorCode: errorCode(error) }, 'health check failed');
      return 'down';
    }
  }

  private withTimeout<T>(promise: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new HealthCheckTimeoutError()), this.config.health.timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }
}

function errorCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const { code, name } = error as { code?: unknown; name?: unknown };
    if (typeof code === 'string' && code) return code;
    if (typeof name === 'string' && name) return name;
  }
  return 'UNKNOWN';
}
