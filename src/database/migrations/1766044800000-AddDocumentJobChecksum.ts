import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * SHA-256 of the uploaded file (T07). Unique, so the same content is processed once: a second
 * upload of it returns the existing job. Added NOT NULL without a default, because no job rows
 * exist before T07.
 */
export class AddDocumentJobChecksum1766044800000 implements MigrationInterface {
  name = 'AddDocumentJobChecksum1766044800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE document_jobs
        ADD COLUMN checksum CHAR(64) NOT NULL AFTER storage_path,
        ADD UNIQUE KEY uq_document_jobs_checksum (checksum)
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE document_jobs
        DROP INDEX uq_document_jobs_checksum,
        DROP COLUMN checksum
    `);
  }
}
