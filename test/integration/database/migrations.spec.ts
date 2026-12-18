import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { loadConfig } from '../../../src/config/app-config';
import { buildDataSourceOptions } from '../../../src/database/database-options';

/**
 * Runs every migration up and back down on a fresh, throwaway database (T05 AC).
 * Needs `docker compose up -d mysql`; connects as root to create and drop the database.
 */
describe('database migrations', () => {
  const config = loadConfig({ ...process.env, NODE_ENV: 'test' });
  const rootPassword = process.env.MYSQL_ROOT_PASSWORD ?? '';
  const database = `docproc_it_${randomBytes(4).toString('hex')}`;

  let admin: DataSource;
  let dataSource: DataSource;

  const tables = async (): Promise<string[]> => {
    const rows: { name: string }[] = await dataSource.query(
      'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name',
      [database],
    );
    return rows.map((r) => r.name);
  };

  const indexes = async (table: string): Promise<Record<string, string>> => {
    const rows: { name: string; nonUnique: number; columns: string }[] = await dataSource.query(
      `SELECT index_name AS name, MAX(non_unique) AS nonUnique,
              GROUP_CONCAT(column_name ORDER BY seq_in_index) AS columns
         FROM information_schema.statistics
        WHERE table_schema = ? AND table_name = ?
        GROUP BY index_name`,
      [database, table],
    );
    return Object.fromEntries(
      rows.map((r) => [r.name, `${Number(r.nonUnique) ? 'INDEX' : 'UNIQUE'}(${r.columns})`]),
    );
  };

  const insertJob = (
    id: string,
    idempotencyKey: string | null,
    checksum?: string,
  ): Promise<unknown> =>
    dataSource.query(
      `INSERT INTO document_jobs
         (id, original_filename, mime_type, size_bytes, storage_path, checksum, idempotency_key)
       VALUES (?, 'a.pdf', 'application/pdf', 10, 'x/a.pdf', ?, ?)`,
      [id, checksum ?? randomBytes(32).toString('hex'), idempotencyKey],
    );

  beforeAll(async () => {
    const rootOptions = { ...config.db, username: 'root', password: rootPassword };
    admin = new DataSource({ type: 'mysql', ...rootOptions, database: undefined });
    await admin.initialize();
    await admin.query(`CREATE DATABASE \`${database}\``);
    dataSource = new DataSource(
      buildDataSourceOptions({ ...config, db: { ...rootOptions, database } }),
    );
    await dataSource.initialize();
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
    if (admin?.isInitialized) {
      await admin.query(`DROP DATABASE IF EXISTS \`${database}\``);
      await admin.destroy();
    }
  });

  it('starts from an empty database', async () => {
    expect(await tables()).toEqual([]);
  });

  it('applies all migrations', async () => {
    const applied = await dataSource.runMigrations({ transaction: 'each' });
    expect(applied.length).toBeGreaterThan(0);
    expect(await tables()).toEqual([
      'document_jobs',
      'job_attempts',
      'typeorm_migrations',
      'vendor_submissions',
    ]);
    expect(await dataSource.showMigrations()).toBe(false);
  });

  it('creates the keys and indexes from T05, T07 and T18', async () => {
    expect(await indexes('document_jobs')).toEqual({
      PRIMARY: 'UNIQUE(id)',
      uq_document_jobs_idempotency_key: 'UNIQUE(idempotency_key)',
      uq_document_jobs_checksum: 'UNIQUE(checksum)',
      idx_document_jobs_status_updated_at: 'INDEX(status,updated_at)',
    });
    expect(await indexes('job_attempts')).toEqual({
      PRIMARY: 'UNIQUE(id)',
      uq_job_attempts_job_stage_round_attempt: 'UNIQUE(job_id,stage,retry_round,attempt_no)',
    });
    expect(await indexes('vendor_submissions')).toEqual({
      PRIMARY: 'UNIQUE(id)',
      uq_vendor_submissions_job_attempt: 'UNIQUE(job_id,attempt_no)',
      idx_vendor_submissions_status_sent_at: 'INDEX(status,sent_at)',
    });
  });

  it('matches the entities, so no schema drift is pending', async () => {
    const sql = await dataSource.driver.createSchemaBuilder().log();
    expect(sql.upQueries.map((q) => q.query)).toEqual([]);
  });

  it('rejects a second job with the same idempotency key, allows many without one', async () => {
    await insertJob(randomUUID(), 'key-1');
    await expect(insertJob(randomUUID(), 'key-1')).rejects.toThrow(/Duplicate entry/);
    await insertJob(randomUUID(), null);
    await insertJob(randomUUID(), null);
  });

  it('rejects a second job with the same checksum', async () => {
    const checksum = randomBytes(32).toString('hex');
    await insertJob(randomUUID(), null, checksum);
    await expect(insertJob(randomUUID(), null, checksum)).rejects.toThrow(/Duplicate entry/);
  });

  it('numbers attempts per manual retry round (T18)', async () => {
    const jobId = randomUUID();
    await insertJob(jobId, null);
    const [job]: { manual_retry_count: number }[] = await dataSource.query(
      'SELECT manual_retry_count FROM document_jobs WHERE id = ?',
      [jobId],
    );
    expect(job.manual_retry_count).toBe(0);
    const attempt = (round: number | undefined, attemptNo: number): Promise<unknown> =>
      round === undefined
        ? dataSource.query(
            `INSERT INTO job_attempts (job_id, stage, attempt_no, outcome)
             VALUES (?, 'EXTRACTION', ?, 'FAILED')`,
            [jobId, attemptNo],
          )
        : dataSource.query(
            `INSERT INTO job_attempts (job_id, stage, retry_round, attempt_no, outcome)
             VALUES (?, 'EXTRACTION', ?, ?, 'FAILED')`,
            [jobId, round, attemptNo],
          );
    await attempt(undefined, 1); // round defaults to 0
    await attempt(1, 1);
    await expect(attempt(0, 1)).rejects.toThrow(/Duplicate entry/);
    await expect(attempt(1, 1)).rejects.toThrow(/Duplicate entry/);
    // Rows of rounds above 0 cannot be folded back into the old key; down() needs them gone.
    await dataSource.query('DELETE FROM job_attempts WHERE job_id = ?', [jobId]);
  });

  it('keeps one row per send in vendor_submissions and enforces the job FK', async () => {
    const jobId = randomUUID();
    await insertJob(jobId, null);
    const send = (job: string, attemptNo: number): Promise<unknown> =>
      dataSource.query(
        `INSERT INTO vendor_submissions
           (job_id, idempotency_key, attempt_no, payload, payload_hash, payload_version, sent_at)
         VALUES (?, ?, ?, JSON_OBJECT('a', 1), REPEAT('0', 64), 'v1', UTC_TIMESTAMP(3))`,
        [job, job, attemptNo],
      );
    await send(jobId, 1);
    await send(jobId, 2);
    await expect(send(jobId, 2)).rejects.toThrow(/Duplicate entry/);
    await expect(send(randomUUID(), 1)).rejects.toThrow(/foreign key constraint/i);
    const [row]: { status: string }[] = await dataSource.query(
      'SELECT status FROM vendor_submissions WHERE job_id = ? AND attempt_no = 1',
      [jobId],
    );
    expect(row.status).toBe('SENDING');
  });

  it('reverts every migration, leaving only the migrations table', async () => {
    while ((await dataSource.query('SELECT COUNT(*) AS n FROM typeorm_migrations'))[0].n > 0) {
      await dataSource.undoLastMigration({ transaction: 'each' });
    }
    expect(await tables()).toEqual(['typeorm_migrations']);
  });
});
