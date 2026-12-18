import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Initial schema: document_jobs, job_attempts, vendor_submissions (T05, ADR-0002).
 * Written by hand so the column types are exact; keep the entities in step with it.
 */
export class InitialSchema1766030400000 implements MigrationInterface {
  name = 'InitialSchema1766030400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE document_jobs (
        id CHAR(36) NOT NULL,
        status ENUM('RECEIVED','EXTRACTING','EXTRACTED','SUBMITTING','COMPLETED','FAILED') NOT NULL DEFAULT 'RECEIVED',
        original_filename VARCHAR(255) NOT NULL,
        mime_type VARCHAR(100) NOT NULL,
        size_bytes INT UNSIGNED NOT NULL,
        storage_path VARCHAR(512) NOT NULL,
        idempotency_key VARCHAR(128) NULL,
        extraction_result JSON NULL,
        extraction_deadline_at DATETIME(3) NULL,
        attempt_count INT NOT NULL DEFAULT 0,
        next_retry_at DATETIME(3) NULL,
        failed_stage ENUM('EXTRACTION','SUBMISSION') NULL,
        error_code VARCHAR(64) NULL,
        error_message VARCHAR(255) NULL,
        vendor_reference VARCHAR(128) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY uq_document_jobs_idempotency_key (idempotency_key),
        KEY idx_document_jobs_status_updated_at (status, updated_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);

    await queryRunner.query(`
      CREATE TABLE job_attempts (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        job_id CHAR(36) NOT NULL,
        stage ENUM('EXTRACTION','SUBMISSION') NOT NULL,
        attempt_no INT UNSIGNED NOT NULL,
        outcome ENUM('SUCCESS','RETRY_SCHEDULED','FAILED') NOT NULL,
        error_code VARCHAR(64) NULL,
        http_status SMALLINT UNSIGNED NULL,
        duration_ms INT UNSIGNED NULL,
        retry_delay_ms INT UNSIGNED NULL,
        model_version VARCHAR(64) NULL,
        response_id VARCHAR(128) NULL,
        prompt_tokens INT UNSIGNED NULL,
        output_tokens INT UNSIGNED NULL,
        thoughts_tokens INT UNSIGNED NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY uq_job_attempts_job_stage_attempt (job_id, stage, attempt_no),
        CONSTRAINT fk_job_attempts_job FOREIGN KEY (job_id)
          REFERENCES document_jobs (id) ON DELETE RESTRICT ON UPDATE RESTRICT
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);

    await queryRunner.query(`
      CREATE TABLE vendor_submissions (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        job_id CHAR(36) NOT NULL,
        idempotency_key VARCHAR(64) NOT NULL,
        attempt_no INT UNSIGNED NOT NULL,
        status ENUM('SENDING','CONFIRMED','REJECTED') NOT NULL DEFAULT 'SENDING',
        payload JSON NOT NULL,
        payload_hash CHAR(64) NOT NULL,
        payload_version VARCHAR(16) NOT NULL,
        http_status SMALLINT UNSIGNED NULL,
        vendor_reference VARCHAR(128) NULL,
        error_code VARCHAR(64) NULL,
        sent_at DATETIME(3) NOT NULL,
        completed_at DATETIME(3) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uq_vendor_submissions_job_attempt (job_id, attempt_no),
        KEY idx_vendor_submissions_status_sent_at (status, sent_at),
        CONSTRAINT fk_vendor_submissions_job FOREIGN KEY (job_id)
          REFERENCES document_jobs (id) ON DELETE RESTRICT ON UPDATE RESTRICT
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE vendor_submissions');
    await queryRunner.query('DROP TABLE job_attempts');
    await queryRunner.query('DROP TABLE document_jobs');
  }
}
