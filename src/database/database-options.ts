import { join } from 'node:path';
import type { DataSourceOptions } from 'typeorm';
import type { AppConfig } from '../config/app-config';
import { DocumentJob } from '../document-jobs/entities/document-job.entity';
import { JobAttempt } from '../document-jobs/entities/job-attempt.entity';
import { VendorSubmission } from '../vendor-submission/entities/vendor-submission.entity';

export const ENTITIES = [DocumentJob, JobAttempt, VendorSubmission];

/**
 * TypeORM options shared by the Nest app (DatabaseModule) and the migration CLI
 * (data-source.ts), so both always see the same entities and migrations.
 * The schema changes only through migrations: `synchronize` is always off.
 */
export function buildDataSourceOptions(config: AppConfig): DataSourceOptions {
  return {
    type: 'mysql',
    host: config.db.host,
    port: config.db.port,
    username: config.db.username,
    password: config.db.password,
    database: config.db.database,
    charset: 'utf8mb4',
    timezone: 'Z',
    // MySQL 8.4 uses caching_sha2_password; without TLS the driver must fetch the server's
    // RSA key on a user's first login after a restart, or the connection is refused.
    extra: { allowPublicKeyRetrieval: true },
    entities: ENTITIES,
    migrations: [join(__dirname, 'migrations', '*.{ts,js}')],
    migrationsTableName: 'typeorm_migrations',
    synchronize: false,
    migrationsRun: false,
    logging: false,
  };
}
