import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Manual retry rounds (T18). `document_jobs.manual_retry_count` is the current round;
 * `job_attempts.retry_round` records the round of each attempt, so a manual retry starts a fresh
 * set of attempt numbers while the earlier history is kept. The unique key is swapped in one
 * statement because the job_id foreign key needs an index that starts with job_id at all times.
 */
export class AddManualRetryRounds1766102400000 implements MigrationInterface {
  name = 'AddManualRetryRounds1766102400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE document_jobs
        ADD COLUMN manual_retry_count INT UNSIGNED NOT NULL DEFAULT 0 AFTER attempt_count
    `);
    await queryRunner.query(`
      ALTER TABLE job_attempts
        ADD COLUMN retry_round INT UNSIGNED NOT NULL DEFAULT 0 AFTER stage,
        DROP INDEX uq_job_attempts_job_stage_attempt,
        ADD UNIQUE KEY uq_job_attempts_job_stage_round_attempt (job_id, stage, retry_round, attempt_no)
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Fails with a duplicate-key error if rounds above 0 exist; reverting then needs a data decision.
    await queryRunner.query(`
      ALTER TABLE job_attempts
        DROP INDEX uq_job_attempts_job_stage_round_attempt,
        ADD UNIQUE KEY uq_job_attempts_job_stage_attempt (job_id, stage, attempt_no),
        DROP COLUMN retry_round
    `);
    await queryRunner.query('ALTER TABLE document_jobs DROP COLUMN manual_retry_count');
  }
}
