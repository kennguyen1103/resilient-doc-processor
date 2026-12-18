import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import { JOB_STATUSES, type JobStatus } from '../job-status';
import { JOB_STAGES, type JobStage } from './job-enums';

/** One uploaded document and its progress. MySQL is the source of truth for `status`. */
@Entity({ name: 'document_jobs' })
@Index('idx_document_jobs_status_updated_at', ['status', 'updatedAt'])
@Index('uq_document_jobs_idempotency_key', ['idempotencyKey'], { unique: true })
@Index('uq_document_jobs_checksum', ['checksum'], { unique: true })
export class DocumentJob {
  /** UUID v4. */
  @PrimaryColumn({ type: 'char', length: 36 })
  id!: string;

  @Column({ type: 'enum', enum: JOB_STATUSES, default: 'RECEIVED' })
  status!: JobStatus;

  @Column({ name: 'original_filename', type: 'varchar', length: 255 })
  originalFilename!: string;

  @Column({ name: 'mime_type', type: 'varchar', length: 100 })
  mimeType!: string;

  @Column({ name: 'size_bytes', type: 'int', unsigned: true })
  sizeBytes!: number;

  @Column({ name: 'storage_path', type: 'varchar', length: 512 })
  storagePath!: string;

  /** SHA-256 (hex) of the file content; one job per distinct content (T07). Never log it. */
  @Column({ type: 'char', length: 64 })
  checksum!: string;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 128, nullable: true })
  idempotencyKey!: string | null;

  /** Validated extraction output. Sensitive: never log it. */
  @Column({ name: 'extraction_result', type: 'json', nullable: true })
  extractionResult!: unknown;

  @Column({ name: 'extraction_deadline_at', type: 'datetime', precision: 3, nullable: true })
  extractionDeadlineAt!: Date | null;

  @Column({ name: 'attempt_count', type: 'int', default: 0 })
  attemptCount!: number;

  /** Manual retries so far (T18); also the current retry round of the job. */
  @Column({ name: 'manual_retry_count', type: 'int', unsigned: true, default: 0 })
  manualRetryCount!: number;

  @Column({ name: 'next_retry_at', type: 'datetime', precision: 3, nullable: true })
  nextRetryAt!: Date | null;

  @Column({ name: 'failed_stage', type: 'enum', enum: JOB_STAGES, nullable: true })
  failedStage!: JobStage | null;

  @Column({ name: 'error_code', type: 'varchar', length: 64, nullable: true })
  errorCode!: string | null;

  /** Safe message from the error table only, never upstream text. */
  @Column({ name: 'error_message', type: 'varchar', length: 255, nullable: true })
  errorMessage!: string | null;

  @Column({ name: 'vendor_reference', type: 'varchar', length: 128, nullable: true })
  vendorReference!: string | null;

  @Column({
    name: 'created_at',
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
  })
  createdAt!: Date;

  @Column({
    name: 'updated_at',
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
    onUpdate: 'CURRENT_TIMESTAMP(3)',
  })
  updatedAt!: Date;
}
