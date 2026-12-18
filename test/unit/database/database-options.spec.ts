import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../../../src/database/database-options';
import { DocumentJob } from '../../../src/document-jobs/entities/document-job.entity';
import { JobAttempt } from '../../../src/document-jobs/entities/job-attempt.entity';
import { VendorSubmission } from '../../../src/vendor-submission/entities/vendor-submission.entity';
import { testConfig } from '../../support/test-config';

describe('buildDataSourceOptions', () => {
  const config = testConfig({
    DB_HOST: 'db.internal',
    DB_PORT: '3307',
    DB_USER: 'app',
    DB_PASSWORD: 'pw',
    DB_NAME: 'docs',
  });
  const options = buildDataSourceOptions(config);

  it('never changes the schema outside migrations', () => {
    expect(options.synchronize).toBe(false);
    expect(options.migrationsRun).toBe(false);
  });

  it('connects to MySQL with the configured settings, in UTC', () => {
    expect(options).toMatchObject({
      type: 'mysql',
      host: 'db.internal',
      port: 3307,
      username: 'app',
      password: 'pw',
      database: 'docs',
      timezone: 'Z',
      charset: 'utf8mb4',
      extra: { allowPublicKeyRetrieval: true },
    });
  });

  it('registers every entity and builds valid metadata for them', async () => {
    expect(options.entities).toEqual([DocumentJob, JobAttempt, VendorSubmission]);
    const dataSource = new DataSource(options);
    // Builds entity metadata without opening a connection.
    await (dataSource as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
    expect(dataSource.entityMetadatas.map((m) => m.tableName).sort()).toEqual([
      'document_jobs',
      'job_attempts',
      'vendor_submissions',
    ]);
  });
});
